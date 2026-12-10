/*!
 * The file selection of the FACET source scan, as the browser scanner makes
 * it: FACET Core walks every source root with github.com/boyter/gocodewalker
 * v1.5.1 and its bundled go-gitignore matcher, which uses
 * github.com/danwakefield/fnmatch. This module ports that selection, quirks
 * included, so a snapshot leaves out exactly the files the scan would skip.
 *
 * gocodewalker: Copyright (c) 2021 Ben Boyter.
 * go-gitignore: Copyright (c) 2016 Denormal Limited. Both under these terms:
 *
 *   Permission is hereby granted, free of charge, to any person obtaining a
 *   copy of this software and associated documentation files (the
 *   "Software"), to deal in the Software without restriction, including
 *   without limitation the rights to use, copy, modify, merge, publish,
 *   distribute, sublicense, and/or sell copies of the Software, and to permit
 *   persons to whom the Software is furnished to do so, subject to the
 *   following conditions:
 *
 *   The above copyright notice and this permission notice shall be included
 *   in all copies or substantial portions of the Software.
 *
 *   THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS
 *   OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
 *   MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN
 *   NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM,
 *   DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
 *   OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE
 *   USE OR OTHER DEALINGS IN THE SOFTWARE.
 *
 * fnmatch: Copyright (c) 2016, Daniel Wakefield. All rights reserved.
 *
 *   Redistribution and use in source and binary forms, with or without
 *   modification, are permitted provided that the following conditions are
 *   met:
 *
 *   * Redistributions of source code must retain the above copyright notice,
 *     this list of conditions and the following disclaimer.
 *
 *   * Redistributions in binary form must reproduce the above copyright
 *     notice, this list of conditions and the following disclaimer in the
 *     documentation and/or other materials provided with the distribution.
 *
 *   THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS
 *   IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO,
 *   THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
 *   PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR
 *   CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL,
 *   EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO,
 *   PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR
 *   PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF
 *   LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING
 *   NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS
 *   SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */
// @facet: workspace/hosting/browser-extension
// @facet-role: related

// The ignore files the walker reads in every directory it enters. Core adds
// .facetignore as its own ignore file beside .gitignore and .ignore.
export const GITIGNORE = ".gitignore";
export const IGNORE = ".ignore";
export const GITMODULES = ".gitmodules";
export const FACETIGNORE = ".facetignore";
// Directories the walker never enters, whatever an ignore file says.
const EXCLUDED_DIRECTORIES = new Set([".git", ".svn", ".hg"]);

// --- lexer -------------------------------------------------------------------

const EOF = 0,
  CR = 0x0d,
  NEWLINE = 0x0a,
  COMMENT = 0x23,
  SEPARATOR = 0x2f,
  ESCAPE = 0x5c,
  SPACE = 0x20,
  TAB = 0x09,
  NEGATION = 0x21,
  WILDCARD = 0x2a;

const T = {
  EOF: "EOF",
  EOL: "EOL",
  WHITESPACE: "WHITESPACE",
  COMMENT: "COMMENT",
  SEPARATOR: "SEPARATOR",
  NEGATION: "NEGATION",
  PATTERN: "PATTERN",
  ANY: "ANY",
  BAD: "BAD",
};

const INVALID = new Error("invalid pattern");
const CARRIAGE_RETURN = new Error("carriage return without newline");

// Reads runes as Go's bufio reader does. A NUL rune reads as the end of the
// file, as it does in the original.
class Lexer {
  constructor(text) {
    this.runes = Array.from(text, (c) => c.codePointAt(0));
    this.next = 0;
    this.unreadRunes = [];
    this.column = 1;
    this.previous = [];
  }
  read() {
    let r;
    if (this.unreadRunes.length) r = this.unreadRunes.pop();
    else {
      if (this.next >= this.runes.length) return EOF;
      r = this.runes[this.next++];
    }
    this.column++;
    return r;
  }
  unread(r) {
    if (r === EOF) return;
    this.unreadRunes.push(r);
    if (this.column === 1) {
      if (this.previous.length) this.column = this.previous.pop();
    } else this.column--;
  }
  peek() {
    const r = this.read();
    this.unread(r);
    return r;
  }
  token(type, word, error) {
    if (error) type = T.BAD;
    if (type === T.EOL) {
      this.previous.push(this.column);
      this.column = 1;
    }
    return { token: { type, word }, error };
  }
  lex() {
    const beginning = this.column === 1;
    const r = this.read();
    switch (r) {
      case EOF:
        return this.token(T.EOF, []);
      case SPACE:
      case TAB:
        this.unread(r);
        return this.token(T.WHITESPACE, this.whitespace());
      case CR:
      case NEWLINE: {
        this.unread(r);
        const { word, error } = this.eol();
        return this.token(T.EOL, word, error);
      }
      case SEPARATOR:
        return this.token(T.SEPARATOR, [r]);
      case WILDCARD:
        if (this.peek() === WILDCARD) {
          this.read();
          return this.token(T.ANY, [WILDCARD, WILDCARD]);
        }
        this.unread(r);
        return this.token(T.PATTERN, this.pattern());
      case COMMENT:
        this.unread(r);
        if (beginning) return this.token(T.COMMENT, this.comment());
        return this.token(T.PATTERN, this.pattern());
      case NEGATION:
        if (beginning) return this.token(T.NEGATION, [r]);
      // falls through
      default:
        this.unread(r);
        return this.token(T.PATTERN, this.pattern());
    }
  }
  comment() {
    const word = [];
    for (;;) {
      const r = this.read();
      if (r === CR || r === NEWLINE || r === EOF) {
        this.unread(r);
        return word;
      }
      word.push(r);
    }
  }
  escape() {
    const r = this.peek();
    if (r === CR || r === NEWLINE || r === EOF) return [ESCAPE];
    this.read();
    return [ESCAPE, r];
  }
  eol() {
    const word = [];
    for (;;) {
      let r = this.read();
      if (r === EOF) return { word };
      if (r === CR) {
        word.push(r);
        r = this.read();
        if (r !== NEWLINE) {
          this.unread(r);
          return { word, error: CARRIAGE_RETURN };
        }
      }
      if (r === NEWLINE) {
        word.push(r);
        return { word };
      }
    }
  }
  whitespace() {
    const word = [];
    for (;;) {
      const r = this.read();
      if (r !== SPACE && r !== TAB) {
        this.unread(r);
        return word;
      }
      word.push(r);
    }
  }
  pattern() {
    const word = [];
    for (;;) {
      const r = this.read();
      switch (r) {
        case SPACE:
        case TAB:
        case CR:
        case NEWLINE:
        case SEPARATOR:
        case EOF:
          this.unread(r);
          return word;
        case WILDCARD:
          if (this.peek() === WILDCARD) {
            this.unread(r);
            return word;
          }
          word.push(r);
          break;
        case ESCAPE:
          word.push(...this.escape());
          break;
        default:
          word.push(r);
      }
    }
  }
}

// --- parser ------------------------------------------------------------------

class Parser {
  constructor(text) {
    this.lexer = new Lexer(text);
    this.undone = [];
  }
  parse() {
    const patterns = [];
    for (let pattern; (pattern = this.nextPattern()); ) patterns.push(pattern);
    return patterns;
  }
  nextPattern() {
    for (;;) {
      const { token, error } = this.next();
      if (error) {
        this.skipErrors();
        continue;
      }
      switch (token.type) {
        case T.EOF:
          return null;
        case T.EOL:
        case T.COMMENT:
          continue;
        default: {
          const built = this.build(token);
          if (built.error) {
            this.skipErrors();
            continue;
          }
          if (built.pattern) return built.pattern;
        }
      }
    }
  }
  skipErrors() {
    while (this.skip());
  }
  // Reads to the end of the line; true when that read failed again.
  skip() {
    for (;;) {
      const { token, error } = this.next();
      if (error) return true;
      if (token.type === T.EOL || token.type === T.EOF) return false;
    }
  }
  next() {
    if (this.undone.length) return { token: this.undone.pop() };
    return this.lexer.lex();
  }
  undo(token) {
    this.undone.push(token);
  }
  build(token) {
    if (token.type === T.NEGATION) {
      const { token: next, error } = this.next();
      if (error) return { error };
      const sequence = this.sequence(next);
      if (sequence.error) return { error: sequence.error };
      return { pattern: newPattern([token, ...sequence.tokens]) };
    }
    const sequence = this.sequence(token);
    if (sequence.error) return { error: sequence.error };
    const tokens = sequence.tokens;
    while (tokens.length && tokens[tokens.length - 1].type === T.WHITESPACE) tokens.pop();
    return { pattern: newPattern(tokens) };
  }
  sequence(token) {
    switch (token.type) {
      case T.SEPARATOR:
        return this.separator(token);
      case T.ANY:
        return this.any(token);
      case T.WHITESPACE:
      case T.PATTERN:
        return this.pattern(token);
    }
    this.undo(token);
    return { tokens: null, error: INVALID };
  }
  follow(tokens, rest) {
    return { tokens: [...tokens, ...(rest.tokens ?? [])], error: rest.error };
  }
  separator(token) {
    const tokens = [token];
    const { token: next, error } = this.next();
    if (error) return { tokens, error };
    switch (next.type) {
      case T.ANY:
        return this.follow(tokens, this.any(next));
      case T.WHITESPACE:
      case T.PATTERN:
        return this.follow(tokens, this.pattern(next));
      case T.EOL:
      case T.EOF:
        return { tokens };
      case T.SEPARATOR:
        return this.follow(tokens, this.separator(next));
    }
    this.undo(next);
    return { tokens, error: INVALID };
  }
  any(token) {
    const tokens = [token];
    const { token: next, error } = this.next();
    if (error) return { tokens, error };
    switch (next.type) {
      case T.SEPARATOR:
        return this.follow(tokens, this.separator(next));
      case T.WHITESPACE:
        return { tokens, error: this.eol() };
      case T.EOL:
      case T.EOF:
        return { tokens };
    }
    this.undo(next);
    return { tokens, error: INVALID };
  }
  pattern(token) {
    const tokens = [token];
    const { token: next, error } = this.next();
    if (error) return { tokens, error };
    switch (next.type) {
      case T.SEPARATOR:
        return this.follow(tokens, this.separator(next));
      case T.WHITESPACE:
      case T.PATTERN:
        return this.follow(tokens, this.pattern(next));
      case T.EOL:
      case T.EOF:
        return { tokens };
    }
    this.undo(next);
    return { tokens, error: INVALID };
  }
  eol() {
    const { token, error } = this.next();
    if (error) return error;
    this.undo(token);
    return token.type === T.EOL || token.type === T.EOF ? undefined : INVALID;
  }
}

// --- patterns ----------------------------------------------------------------

const encoder = new TextEncoder();
const word = (tokens) => tokens.map((t) => String.fromCodePoint(...t.word)).join("");

function newPattern(tokens) {
  if (!tokens.length) return null;
  let negated = false,
    anchored = false,
    directory = false;
  if (tokens[0].type === T.NEGATION) {
    negated = true;
    tokens = tokens.slice(1);
  }
  if (tokens[0].type === T.SEPARATOR) {
    anchored = true;
    tokens = tokens.slice(1);
  }
  if (tokens.length && tokens[tokens.length - 1].type === T.SEPARATOR) {
    directory = true;
    tokens = tokens.slice(0, -1);
  }
  const glob = encoder.encode(word(tokens));
  const base = { negated, directory };
  if (tokens.some((t) => t.type === T.ANY)) {
    // "**" matches whole path segments; every other token matches one.
    const parts = tokens
      .filter((t) => t.type !== T.SEPARATOR)
      .map((t) => (t.type === T.ANY ? null : encoder.encode(word([t]))));
    return { ...base, match: (path) => matchAny(path.split("/").map((p) => encoder.encode(p)), parts) };
  }
  if (tokens.some((t) => t.type === T.SEPARATOR))
    // As in the original, an unanchored path pattern matches like an
    // anchored one: from the ignore file's own directory.
    return { ...base, match: (path) => fnmatch(glob, encoder.encode(path), true) };
  return {
    ...base,
    match: (path) =>
      // A name pattern compares the base name, or the whole relative path
      // when anchored, without treating "/" specially.
      fnmatch(glob, encoder.encode(anchored ? path : path.slice(path.lastIndexOf("/") + 1)), false),
  };
}

function matchAny(path, parts) {
  if (!parts.length) return path.length === 0;
  const [part, ...rest] = parts;
  if (part === null)
    return path.length === 0
      ? matchAny(path, rest)
      : matchAny(path, rest) || matchAny(path.slice(1), parts);
  return path.length !== 0 && fnmatch(part, path[0], true) && matchAny(path.slice(1), rest);
}

/** The patterns of one ignore file, in file order. */
export function parseIgnore(text) {
  return new Parser(text).parse();
}

/**
 * The pattern that decides `path` (relative to the ignore file's directory):
 * the last one matching it, or null when none does.
 */
export function decidingPattern(patterns, path, isDirectory) {
  for (let i = patterns.length - 1; i >= 0; i--) {
    const pattern = patterns[i];
    if (pattern.directory && !isDirectory) continue;
    if (pattern.match(path)) return pattern;
  }
  return null;
}

// --- fnmatch -----------------------------------------------------------------

// Decodes one UTF-8 rune as Go does: an invalid byte is U+FFFD of length 1.
function rune(bytes, i) {
  const b = bytes[i];
  if (b < 0x80) return [b, 1];
  const need =
    b >= 0xc2 && b < 0xe0 ? 1 : b >= 0xe0 && b < 0xf0 ? 2 : b >= 0xf0 && b < 0xf5 ? 3 : -1;
  if (need < 0 || i + need >= bytes.length) return [0xfffd, 1];
  let value = b & (0x3f >> need);
  for (let k = 1; k <= need; k++) {
    const c = bytes[i + k];
    if ((c & 0xc0) !== 0x80) return [0xfffd, 1];
    value = (value << 6) | (c & 0x3f);
  }
  if (
    (need === 2 && (value < 0x800 || (value >= 0xd800 && value <= 0xdfff))) ||
    (need === 3 && (value < 0x10000 || value > 0x10ffff))
  )
    return [0xfffd, 1];
  return [value, need + 1];
}

const SLASH = 0x2f;

// fnmatch without FNM_NOESCAPE, FNM_PERIOD, FNM_LEADING_DIR and FNM_CASEFOLD,
// the only flag combinations the matcher uses.
export function fnmatch(pattern, s, pathname, pi = 0, si = 0) {
  while (pi < pattern.length) {
    let [c, n] = rune(pattern, pi);
    pi += n;
    switch (c) {
      case 0x3f: {
        if (si >= s.length) return false;
        const [sc, m] = rune(s, si);
        si += m;
        if (pathname && sc === SLASH) return false;
        break;
      }
      case 0x2a: {
        while (pi < pattern.length && pattern[pi] === 0x2a) pi++;
        if (pi >= pattern.length) return pathname ? s.indexOf(SLASH, si) === -1 : true;
        if (pathname && pattern[pi] === SLASH) {
          const offset = s.indexOf(SLASH, si);
          if (offset === -1) return false;
          si = offset + 1;
          pi += 1;
          break;
        }
        for (let t = si; t < s.length; t += rune(s, t)[1]) {
          if (fnmatch(pattern, s, pathname, pi, t)) return true;
          if (pathname && s[t] === SLASH) break;
        }
        return false;
      }
      case 0x5b: {
        if (si >= s.length) return false;
        if (pathname && s[si] === SLASH) return false;
        const [sc, m] = rune(s, si);
        si += m;
        const next = rangematch(pattern, pi, sc);
        if (next < 0) return false;
        pi = next;
        break;
      }
      case 0x5c:
        if (pi < pattern.length) {
          [c, n] = rune(pattern, pi);
          pi += n;
        }
      // falls through
      default: {
        if (si >= s.length) return false;
        const [sc, m] = rune(s, si);
        si += m;
        if (sc !== c) return false;
      }
    }
  }
  return si >= s.length;
}

// The pattern offset after a matching bracket expression, or -1.
function rangematch(pattern, pi, test) {
  if (pi >= pattern.length) return -1;
  let negate = false,
    matched = false;
  if (pattern[pi] === 0x5e || pattern[pi] === 0x21) {
    negate = true;
    pi++;
  }
  while (!matched && pattern.length - pi > 1 && pattern[pi] !== 0x5d) {
    let [c, n] = rune(pattern, pi);
    pi += n;
    if (c === 0x5c) {
      if (pattern.length - pi > 1) {
        [c, n] = rune(pattern, pi);
        pi += n;
      } else return -1;
    }
    // The original reads past the end here and stops the scan with a panic.
    if (pi >= pattern.length) return -1;
    if (pattern[pi] === 0x2d && pattern.length - pi > 1 && pattern[pi + 1] !== 0x5d) {
      pi++;
      let [c2, n2] = rune(pattern, pi);
      pi += n2;
      if (c2 === 0x5c) {
        if (pattern.length - pi > 0) {
          [c2, n2] = rune(pattern, pi);
          pi += n2;
        } else return -1;
      }
      if (c <= test && test <= c2) matched = true;
    } else if (c === test) matched = true;
  }
  let ok = false;
  while (!ok && pi < pattern.length) {
    const [c, n] = rune(pattern, pi);
    pi += n;
    if (c === 0x5c && pi < pattern.length) pi += rune(pattern, pi)[1];
    else if (c === 0x5d) ok = true;
  }
  return ok && matched !== negate ? pi : -1;
}

// --- the walk ----------------------------------------------------------------

/** The submodule paths a .gitmodules file declares, as the walker reads them. */
export function gitModuleFolders(text) {
  const out = [];
  for (const line of text.split("\n")) {
    // Go's \s is ASCII whitespace and "." stops at a newline only.
    const match = /^[\t\n\f\r ]*path[\t\n\f\r ]*=[\t\n\f\r ]*(.*)/.exec(line);
    if (match) out.push(trimGoSpace(match[1]));
  }
  return out;
}

// strings.TrimSpace: Unicode white space, as Go defines it.
const GO_SPACE = new Set([
  0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x20, 0x85, 0xa0, 0x1680, 0x2000, 0x2001, 0x2002, 0x2003,
  0x2004, 0x2005, 0x2006, 0x2007, 0x2008, 0x2009, 0x200a, 0x2028, 0x2029, 0x202f, 0x205f,
  0x3000,
]);
function trimGoSpace(value) {
  const chars = Array.from(value);
  let start = 0,
    end = chars.length;
  while (start < end && GO_SPACE.has(chars[start].codePointAt(0))) start++;
  while (end > start && GO_SPACE.has(chars[end - 1].codePointAt(0))) end--;
  return chars.slice(start, end).join("");
}

function directoryTree(paths) {
  const tree = new Map([["", { files: [], dirs: new Set() }]]);
  for (const path of paths) {
    const parts = path.split("/");
    let dir = "";
    for (let i = 0; i < parts.length - 1; i++) {
      const child = dir ? `${dir}/${parts[i]}` : parts[i];
      tree.get(dir).dirs.add(parts[i]);
      if (!tree.has(child)) tree.set(child, { files: [], dirs: new Set() });
      dir = child;
    }
    tree.get(dir).files.push(parts[parts.length - 1]);
  }
  return tree;
}

/**
 * The files the source scan reads from a repository holding `paths`: the
 * walk from each source root ("." is the repository root) through every
 * .gitignore, .ignore, .facetignore and .gitmodules it meets on the way down.
 * As in Core, the walk from a root reads no ignore file above that root.
 * `read(path)` returns an ignore file's text; only files in directories the
 * walk enters are read. Returns the selected files and the ignore files read.
 */
export async function sourceSelection(paths, roots, read) {
  const tree = directoryTree(paths);
  const selected = new Set(),
    consulted = new Set();
  const decide = (lists, path, isDirectory) => {
    let ignored = false;
    for (const list of lists)
      for (const ignore of list) {
        const rel = ignore.base ? path.slice(ignore.base.length + 1) : path;
        const pattern = decidingPattern(ignore.patterns, rel, isDirectory);
        if (pattern) ignored = !pattern.negated;
      }
    return ignored;
  };
  async function walk(dir, gitignores, ignores, modules, custom) {
    const node = tree.get(dir);
    const join = (name) => (dir ? `${dir}/${name}` : name);
    const kinds = [GITIGNORE, IGNORE, GITMODULES, FACETIGNORE].filter((name) =>
      node.files.includes(name),
    );
    const texts = await Promise.all(
      kinds.map(async (name) => {
        consulted.add(join(name));
        return read(join(name));
      }),
    );
    kinds.forEach((name, i) => {
      const text = texts[i];
      if (name === GITIGNORE) gitignores = [...gitignores, { base: dir, patterns: parseIgnore(text) }];
      if (name === IGNORE) ignores = [...ignores, { base: dir, patterns: parseIgnore(text) }];
      if (name === FACETIGNORE) custom = [...custom, { base: dir, patterns: parseIgnore(text) }];
      if (name === GITMODULES)
        modules = [
          ...modules,
          ...gitModuleFolders(text).map((path) => ({ base: dir, patterns: parseIgnore(path) })),
        ];
    });
    for (const name of node.files)
      if (!decide([gitignores, ignores, custom], join(name), false)) selected.add(join(name));
    for (const name of [...node.dirs].sort()) {
      const path = join(name);
      if (EXCLUDED_DIRECTORIES.has(name) || decide([gitignores, ignores, custom, modules], path, true))
        continue;
      await walk(path, gitignores, ignores, modules, custom);
    }
  }
  for (const root of roots) {
    const dir = root === "." ? "" : root;
    if (tree.has(dir)) await walk(dir, [], [], [], []);
  }
  return { selected, consulted };
}
