/**
 * Markdown into the editor and back.
 *
 * A page is cut into its top-level blocks by the wiki's own reader
 * (`parseSpans` in `../../wiki/markdown.ts`), so the editor sees the same blocks
 * the reader draws. Each block keeps its source text. Writing the page back
 * (`saveMarkdown`) gives every block the reader did not change its source text
 * byte for byte and serialises only the blocks that changed or are new: a
 * one-word edit is a one-line diff.
 *
 * BlockNote's markdown conversion (`tryParseMarkdownToBlocks`,
 * `blocksToMarkdownLossy`) reads and writes the blocks that do change. The wiki
 * adds three things to it, handled here: `atlas:` links become chips on the way in
 * and plain links again on the way out, and callouts and `atlas` embeds are blocks
 * of their own written back by hand (see the grammar in `../markdown.ts`). An embed
 * keeps its YAML verbatim, whatever it selects.
 *
 * What BlockNote cannot carry faithfully (images, raw HTML, footnotes, reference
 * links, aligned tables, titled or autolinked web links, strikethrough, task
 * items, entities, setext headings, rules) stays a raw block: drawn as the reader
 * draws it, not editable in the rich view, and written back as it was. The
 * Markdown view edits it.
 *
 * @facet: customization/documents/wiki-plugin
 * @facet-role: related
 */

import { parseSpans, type WikiBlock } from "../../wiki/markdown";
import {
  calloutToMarkdown,
  embedToMarkdown,
  hrefOf,
  refOf,
  splitMarkdown,
  type AtlasRef,
} from "../markdown";
import {
  chipOf,
  type WikiEditorBlock,
  type WikiEditorType,
  type WikiPartialBlock,
} from "./schema";

/** The loose shape of BlockNote content this module walks. */
type Node = { type: string; [key: string]: unknown };

const CHIP_TYPES = ["wikiLink", "recordLink", "scenarioLink", "termLink"];

function textOf(content: unknown): string {
  if (!Array.isArray(content)) return "";
  return content
    .map((part: Node) =>
      typeof part.text === "string"
        ? part.text
        : textOf((part as { content?: unknown }).content),
    )
    .join("");
}

/* Carried atlas: links ------------------------------------------------------------ */

/**
 * BlockNote's markdown conversion keeps only links of the schemes it trusts: it
 * reads an `atlas:` link as bare text and writes one with an empty target, so
 * every reference would be lost on the first save. Inside the editor an
 * `atlas:` href is therefore carried in an https address that cannot resolve
 * (`.invalid`), and the page's markdown gets the `atlas:` href back on the way
 * out. A link title rides in the carrier's fragment (`#title=`), an autolink
 * (`<atlas:…>`) as `#auto`; both stay links so the title and the form survive.
 * References without either become chips; the other `atlas:` kinds (file,
 * anchor, contents, role) stay links with the carried href.
 */
const CARRIER = "https://atlas.invalid/";
const CARRIER_PATTERN = "https://atlas\\.invalid/";

/** An `atlas:` href, one level of balanced parentheses allowed. */
const ATLAS_HREF = String.raw`atlas:(?:[^()\s<>"]|\([^()\s<>"]*\))+`;

const carry = (href: string, suffix = "") =>
  `${CARRIER}${encodeURIComponent(href)}${suffix}`;

export function carryAtlasLinks(markdown: string): string {
  return markdown
    .replace(
      new RegExp(String.raw`\]\((${ATLAS_HREF})\s+"((?:[^"\\]|\\.)*)"\)`, "g"),
      (_all, href: string, title: string) =>
        `](${carry(href, `#title=${encodeURIComponent(unescapeTitle(title))}`)})`,
    )
    .replace(
      new RegExp(String.raw`\]\((${ATLAS_HREF})\)`, "g"),
      (_all, href: string) => `](${carry(href)})`,
    )
    .replace(
      new RegExp(String.raw`<(${ATLAS_HREF})>`, "g"),
      (_all, href: string) => `[${href}](${carry(href, "#auto")})`,
    );
}

/** A link title as markdown reads it: a backslash escapes the next character. */
const unescapeTitle = (title: string) => title.replace(/\\(.)/g, "$1");

/** A link title as markdown must write it inside double quotes. */
const escapeTitle = (title: string) => title.replace(/[\\"]/g, "\\$&");

type Carried = { href: string; title?: string; auto?: boolean };

/** What a carrier address carries, or null when it carries no `atlas:` href. */
export function carriedOf(address: string): Carried | null {
  if (!address.startsWith(CARRIER)) return null;
  const rest = address.slice(CARRIER.length);
  const hash = rest.indexOf("#");
  const encoded = hash < 0 ? rest : rest.slice(0, hash);
  const fragment = hash < 0 ? "" : rest.slice(hash + 1);
  let href: string;
  let title: string | undefined;
  try {
    href = decodeURIComponent(encoded);
    if (fragment.startsWith("title="))
      title = decodeURIComponent(fragment.slice("title=".length));
  } catch {
    return null;
  }
  // Only an `atlas:` href is ever carried; anything else stays as it is.
  if (!/^atlas:/i.test(href)) return null;
  return { href, title, auto: fragment === "auto" || undefined };
}

/** The page's markdown with every carried href written as the `atlas:` href again. */
export function restoreAtlasLinks(markdown: string): string {
  return markdown
    .replace(
      new RegExp(String.raw`\[([^\]]*)\]\((${CARRIER_PATTERN}[^)\s]+)\)`, "g"),
      (all, label: string, address: string) => {
        const carried = carriedOf(address);
        if (!carried) return all;
        if (carried.auto && label === carried.href) return `<${carried.href}>`;
        const title =
          carried.title !== undefined ? ` "${escapeTitle(carried.title)}"` : "";
        return `[${label}](${carried.href}${title})`;
      },
    )
    .replace(
      new RegExp(String.raw`\]\((${CARRIER_PATTERN}[^)\s]+)\)`, "g"),
      (all, address: string) => {
        const carried = carriedOf(address);
        return carried ? `](${carried.href})` : all;
      },
    );
}

/** An inline array with `atlas:` links turned into chips, or chips into links. */
function mapInlines(content: unknown, way: "in" | "out"): unknown {
  if (!Array.isArray(content)) return content;
  return content.map((part: Node) => {
    if (way === "in" && part.type === "link") {
      const carried = carriedOf(String(part.href ?? ""));
      if (!carried || carried.title !== undefined || carried.auto) return part;
      const ref = refOf(carried.href);
      return ref ? chipOf(ref, textOf(part.content)) : part;
    }
    if (way === "out" && CHIP_TYPES.includes(part.type)) {
      const ref = chipRef(part);
      const props = part.props as Record<string, string>;
      return {
        type: "link",
        href: carry(hrefOf(ref)),
        content: [{ type: "text", text: props.label, styles: {} }],
      };
    }
    return part;
  });
}

function chipRef(part: Node): AtlasRef {
  const props = part.props as Record<string, string>;
  return part.type === "wikiLink"
    ? { kind: "wiki", path: props.path }
    : part.type === "recordLink"
      ? { kind: "record", id: props.id }
      : part.type === "scenarioLink"
        ? { kind: "promise", record: props.record, scenario: props.scenario }
        : { kind: "term", term: props.term };
}

/** A block's content (inline or table) and its children, mapped. */
function mapBlock<T extends Node>(block: T, way: "in" | "out"): T {
  const content = block.content as
    { type?: string; rows?: { cells: unknown[] }[] } | unknown[] | undefined;
  let next: unknown = content;
  if (Array.isArray(content)) next = mapInlines(content, way);
  else if (content && content.type === "tableContent" && content.rows)
    next = {
      ...content,
      rows: content.rows.map((row) => ({
        ...row,
        cells: row.cells.map((cell) =>
          Array.isArray(cell)
            ? mapInlines(cell, way)
            : cell && typeof cell === "object" && "content" in cell
              ? {
                  ...cell,
                  content: mapInlines(
                    (cell as { content: unknown }).content,
                    way,
                  ),
                }
              : cell,
        ),
      })),
    };
  const children = Array.isArray(block.children)
    ? (block.children as Node[]).map((child) => mapBlock(child, way))
    : block.children;
  return { ...block, content: next, children };
}

/* Blocks the editor keeps raw ----------------------------------------------------- */

/** Reference definitions (`[label]: target`) anywhere on the page, by label. */
function definedLabels(markdown: string): string[] {
  const labels: string[] = [];
  for (const match of markdown.matchAll(/^\s{0,3}\[([^\]^][^\]]*)\]:\s*\S/gm))
    labels.push(match[1].toLowerCase());
  return labels;
}

const RAW_PATTERNS: RegExp[] = [
  /!\[[^\]]*\]\(/, // an image
  /<(?!(?:https?|mailto|atlas):)[A-Za-z!/?][^>]*>/, // raw HTML or a comment
  /\[\^[^\]]+\]/, // a footnote or its definition
  /^\s{0,3}\[[^\]]+\]:\s*\S/m, // a reference definition
  /\]\[[^\]]*\]/, // a reference link
  /<(?:https?|mailto):[^>]*>/, // a web autolink
  /\]\((?!atlas:)[^)\s]+\s+["'(]/, // a web link with a title
  /&(?:[a-z][a-z0-9]*|#\d+|#x[0-9a-f]+);/i, // an entity
  /~~/, // strikethrough
  /^\s*[-*+]\s+\[[ xX]\]\s/m, // a task item
  /^\s*=+\s*$/m, // a setext heading
];

/** True when BlockNote cannot carry this block of the page as it is written. */
function isRaw(block: WikiBlock, text: string, labels: string[]): boolean {
  // An embed is a block of its own; a code block is carried as it is.
  if (block.kind === "embed" || block.kind === "code") return false;
  if (block.kind === "rule") return true;
  if (block.kind === "heading" && /^\s*#{5,}/.test(text)) return true;
  if (block.kind === "table") {
    // A table BlockNote can write back: a header row and a plain delimiter row.
    const delimiter = text.split("\n")[1] ?? "";
    if (!/^\s*\|?[\s|-]+\|?\s*$/.test(delimiter) || !delimiter.includes("-"))
      return true;
  }
  if (RAW_PATTERNS.some((pattern) => pattern.test(text))) return true;
  const lower = text.toLowerCase();
  return labels.some((label) => lower.includes(`[${label}]`));
}

/**
 * A block's markdown as BlockNote should read it. The reader joins a paragraph's
 * and a quote's lines with a space; BlockNote would read each line end as a hard
 * break, so the lines are joined here the same way.
 */
function editorText(block: WikiBlock, text: string): string {
  if (block.kind === "paragraph")
    return text
      .split("\n")
      .map((line) => line.trim())
      .join(" ");
  if (block.kind === "quote")
    return `> ${text
      .split("\n")
      .map((line) => line.replace(/^\s{0,3}>\s?/, "").trim())
      .filter(Boolean)
      .join(" ")}`;
  return text;
}

/* The source map ---------------------------------------------------------------------- */

/** One top-level block of the page as it was loaded, with the editor blocks it became. */
export type SourceGroup = {
  /** The block's source text, without the blank lines around it, as its bytes. */
  text: string;
  /** A paragraph's source lines (LF-split), so an edit keeps its hard wraps. */
  lines: string[] | null;
  /** The ids of the top-level editor blocks it became, in order. */
  ids: string[];
  /** Those blocks as the editor held them once loaded. */
  snapshot: string[];
  /** The bullet a list was written with, so an edited list keeps it. */
  bullet: string | null;
};

/** The page as it was loaded: its blocks and the text between them. */
export type SourceMap = {
  /** Text before the first block. */
  lead: string;
  /** Text after the last block. */
  trail: string;
  groups: SourceGroup[];
  /** `between[k]`: the text between block k-1 and block k. */
  between: string[];
  /** The line end the page mostly uses; written blocks take it. */
  eol: string;
};

/** The line end most of a page's lines use, LF on a tie or with none. */
function dominantEnd(ends: string[]): string {
  const count = (end: string) => ends.filter((item) => item === end).length;
  const crlf = count("\r\n");
  const lf = count("\n");
  const cr = count("\r");
  if (crlf > lf && crlf >= cr) return "\r\n";
  if (cr > lf && cr > crlf) return "\r";
  return "\n";
}

let loads = 0;

/** A page's markdown as editor blocks, with the map that writes it back. */
export function loadMarkdown(
  editor: WikiEditorType,
  markdown: string,
): { blocks: WikiPartialBlock[]; map: SourceMap } {
  // The reader parses the page with LF line ends; the map keeps the page's own
  // bytes, so an untouched block keeps CRLF, LF or whatever mix it was written in.
  const body = markdown.replace(/\r\n?/g, "\n");
  const lines = body.split("\n");
  const ends = markdown.match(/\r\n|\r|\n/g) ?? [];
  const offsets: number[] = [];
  const raws: number[] = [];
  let offset = 0;
  let raw = 0;
  lines.forEach((line, n) => {
    offsets.push(offset);
    raws.push(raw);
    offset += line.length + 1;
    raw += line.length + (ends[n]?.length ?? 0);
  });
  const { blocks: parsed, spans } = parseSpans(body);
  const labels = definedLabels(body);
  const load = ++loads;
  const blocks: Node[] = [];
  const map: SourceMap = {
    lead: "",
    trail: "",
    groups: [],
    between: [],
    eol: dominantEnd(ends),
  };
  let previousEnd = 0;
  spans.forEach((span, k) => {
    const from = offsets[span.start];
    const to = offsets[span.end - 1] + lines[span.end - 1].length;
    const text = body.slice(from, to);
    const rawFrom = raws[span.start];
    const rawTo = raws[span.end - 1] + lines[span.end - 1].length;
    if (k === 0) map.lead = markdown.slice(0, rawFrom);
    else map.between.push(markdown.slice(previousEnd, rawFrom));
    previousEnd = rawTo;
    const block = parsed[k];
    const made = blocksOf(editor, block, text, labels);
    const ids = made.map((_, n) => `wiki-${load}-${k}-${n}`);
    made.forEach((item, n) => blocks.push({ ...item, id: ids[n] }));
    map.groups.push({
      text: markdown.slice(rawFrom, rawTo),
      lines: block.kind === "paragraph" ? text.split("\n") : null,
      ids,
      snapshot: [],
      bullet:
        block.kind === "list" && !block.ordered
          ? (/^\s*([-*+])\s/.exec(text)?.[1] ?? null)
          : null,
    });
  });
  // `between[0]` belongs to no pair; keep the indices aligned with `groups`.
  map.between.unshift("");
  map.trail = spans.length ? markdown.slice(previousEnd) : markdown;
  if (!spans.length) map.lead = "";
  if (!blocks.length) blocks.push({ type: "paragraph" });
  return { blocks: blocks as unknown as WikiPartialBlock[], map };
}

/** The editor blocks one block of the page becomes. */
function blocksOf(
  editor: WikiEditorType,
  block: WikiBlock,
  text: string,
  labels: string[],
): Node[] {
  const raw = (): Node[] => [{ type: "rawMarkdown", props: { source: text } }];
  if (isRaw(block, text, labels)) return raw();
  if (block.kind === "embed") {
    const [segment] = splitMarkdown(text);
    return segment?.kind === "embed"
      ? [{ type: "atlasEmbed", props: { yaml: segment.yaml } }]
      : raw();
  }
  if (block.kind === "callout") {
    const [segment] = splitMarkdown(text);
    if (segment?.kind !== "callout") return raw();
    const [first] = editor.tryParseMarkdownToBlocks(
      carryAtlasLinks(segment.text),
    );
    return [
      {
        type: "callout",
        props: { tone: segment.tone },
        content: mapInlines(
          (first as unknown as Node | undefined)?.content ?? [],
          "in",
        ),
      },
    ];
  }
  const made = editor
    .tryParseMarkdownToBlocks(carryAtlasLinks(editorText(block, text)))
    .map((item) => mapBlock(item as unknown as Node, "in"));
  return made.length ? made : raw();
}

/** Records the loaded blocks, so a block the reader leaves alone is known as such. */
export function captureMap(editor: WikiEditorType, map: SourceMap): void {
  for (const group of map.groups)
    group.snapshot = group.ids.map((id) =>
      JSON.stringify(editor.getBlock(id) ?? null),
    );
}

/** A page's markdown as editor blocks (without the map; tests and callers that only read). */
export function markdownToEditor(
  editor: WikiEditorType,
  markdown: string,
): WikiPartialBlock[] {
  return loadMarkdown(editor, markdown).blocks;
}

/* Writing back ------------------------------------------------------------------------- */

/** The editor's blocks as markdown, every block serialised (no source kept). */
export function editorToMarkdown(
  editor: WikiEditorType,
  blocks: WikiEditorBlock[] = editor.document,
): string {
  const text = serialise(editor, blocks as unknown as Node[]);
  return text ? `${text}\n` : "\n";
}

function serialise(editor: WikiEditorType, blocks: Node[]): string {
  const parts: string[] = [];
  let run: Node[] = [];
  const lossy = (list: Node[]) =>
    restoreAtlasLinks(
      editor.blocksToMarkdownLossy(list as unknown as WikiPartialBlock[]),
    ).trim();
  const flush = () => {
    if (run.length) {
      const text = lossy(run);
      if (text) parts.push(text);
    }
    run = [];
  };
  for (const block of blocks) {
    if (block.type === "callout") {
      flush();
      const inline = lossy([
        { type: "paragraph", content: mapInlines(block.content, "out") },
      ]);
      if (inline)
        parts.push(
          calloutToMarkdown(
            (block.props as { tone: string }).tone === "warn" ? "warn" : "info",
            inline,
          ),
        );
    } else if (block.type === "atlasEmbed") {
      flush();
      const yaml = (block.props as { yaml: string }).yaml;
      if (yaml.trim()) parts.push(embedToMarkdown(yaml));
    } else if (block.type === "rawMarkdown") {
      flush();
      const source = (block.props as { source: string }).source;
      if (source.trim()) parts.push(source);
    } else run.push(mapBlock(block, "out"));
  }
  flush();
  return parts.join("\n\n");
}

const isList = (block: Node | undefined) =>
  !!block && /ListItem$/.test(block.type);

type Piece = { text: string; group: number | null; first: Node; last: Node };

/**
 * The editor's blocks as the page's markdown: every block of the page that was
 * not changed in its source text, the others serialised. With nothing changed it
 * is the page's markdown byte for byte.
 */
export function saveMarkdown(editor: WikiEditorType, map: SourceMap): string {
  return written(editor, map).markdown;
}

function written(
  editor: WikiEditorType,
  map: SourceMap,
): { markdown: string; kept: number[]; changed: Node[] } {
  const doc = editor.document as unknown as Node[];
  const where = new Map<string, { group: number; index: number }>();
  map.groups.forEach((group, k) =>
    group.ids.forEach((id, index) => where.set(id, { group: k, index })),
  );
  const used = new Set<number>();
  const intactAt = (i: number): number | null => {
    const found = where.get(String(doc[i]?.id));
    if (!found || found.index !== 0 || used.has(found.group)) return null;
    const group = map.groups[found.group];
    for (let n = 0; n < group.ids.length; n++) {
      const block = doc[i + n];
      if (!block || block.id !== group.ids[n]) return null;
      if (JSON.stringify(block) !== group.snapshot[n]) return null;
    }
    return found.group;
  };
  const pieces: Piece[] = [];
  const changed: Node[] = [];
  let i = 0;
  while (i < doc.length) {
    const k = intactAt(i);
    if (k !== null) {
      const group = map.groups[k];
      used.add(k);
      pieces.push({
        text: group.text,
        group: k,
        first: doc[i],
        last: doc[i + group.ids.length - 1],
      });
      i += group.ids.length;
      continue;
    }
    const run: Node[] = [];
    do run.push(doc[i++]);
    while (i < doc.length && intactAt(i) === null);
    changed.push(...run);
    let text = serialise(editor, run);
    // An edited list keeps the bullet it was written with.
    const origin = where.get(String(run[0].id));
    const source = origin ? map.groups[origin.group] : null;
    const bullet = source?.bullet ?? null;
    if (bullet) text = text.replace(/^(\s*)[-*+](?= )/gm, `$1${bullet}`);
    // An edited paragraph keeps its hard wraps when the edit stays in one line.
    if (run.length === 1 && source?.lines && source.ids.length === 1)
      text = rewrapped(source.lines, text) ?? text;
    text = text.replace(/\n/g, map.eol);
    if (text)
      pieces.push({ text, group: null, first: run[0], last: run.at(-1)! });
  }
  let markdown = "";
  pieces.forEach((piece, n) => {
    if (n > 0) {
      const before = pieces[n - 1];
      markdown +=
        before.group !== null &&
        piece.group !== null &&
        piece.group === before.group + 1
          ? map.between[piece.group]
          : isList(before.last) &&
              isList(piece.first) &&
              before.last.type === piece.first.type
            ? map.eol
            : map.eol + map.eol;
    }
    markdown += piece.text;
  });
  const last = map.groups.length - 1;
  const lead = pieces[0]?.group === 0 ? map.lead : "";
  const trail =
    pieces.at(-1)?.group === last ? map.trail : pieces.length ? map.eol : "";
  return {
    markdown: pieces.length ? `${lead}${markdown}${trail}` : "",
    kept: [...used],
    changed,
  };
}

/**
 * A hard-wrapped paragraph after an edit, wrapped where it was: when the words
 * that changed all sit in one of its source lines, only that line is written
 * anew and the others keep their text. Null when the edit crosses a line break
 * or the paragraph is written differently than it was read (the caller then
 * writes the paragraph on one line).
 */
function rewrapped(lines: string[], written: string): string | null {
  if (lines.length < 2 || written.includes("\n")) return null;
  const words = (line: string) => line.split(/\s+/).filter(Boolean);
  const before = lines.map(words);
  const old = before.flat();
  const now = words(written);
  let prefix = 0;
  while (
    prefix < old.length &&
    prefix < now.length &&
    old[prefix] === now[prefix]
  )
    prefix++;
  let suffix = 0;
  while (
    suffix < old.length - prefix &&
    suffix < now.length - prefix &&
    old[old.length - 1 - suffix] === now[now.length - 1 - suffix]
  )
    suffix++;
  const changedEnd = old.length - suffix;
  const delta = now.length - old.length;
  let start = 0;
  for (let n = 0; n < lines.length; n++) {
    const end = start + before[n].length;
    if (before[n].length && start <= prefix && changedEnd <= end) {
      const kept = now.slice(start, end + delta);
      if (!kept.length) return null;
      const [, lead, , tail] = /^(\s*)([\s\S]*?)(\s*)$/.exec(lines[n])!;
      const out = [...lines];
      out[n] = `${lead}${kept.join(" ")}${tail}`;
      return out.join("\n");
    }
    start = end;
  }
  return null;
}

/* The guard before a save ------------------------------------------------------------- */

/** What a page must not lose without the reader deleting it: references, images, embeds. */
function tokensOf(page: string): string[] {
  const markdown = page.replace(/\r\n?/g, "\n");
  const tokens: string[] = [];
  for (const match of markdown.matchAll(new RegExp(ATLAS_HREF, "g")))
    tokens.push(match[0]);
  for (const match of markdown.matchAll(/!\[[^\]]*\]\([^)\s]+/g))
    tokens.push(match[0]);
  for (const match of markdown.matchAll(/^\s*```atlas\n([\s\S]*?)\n\s*```/gm))
    tokens.push(`embed:${match[1].trim()}`);
  return tokens;
}

/** What the editor's changed blocks still hold, as tokens of the page. */
function tokensOfBlocks(blocks: Node[]): string[] {
  const tokens: string[] = [];
  const inlines = (content: unknown) => {
    if (!Array.isArray(content)) return;
    for (const part of content as Node[]) {
      if (CHIP_TYPES.includes(part.type)) tokens.push(hrefOf(chipRef(part)));
      else if (part.type === "link") {
        const carried = carriedOf(String(part.href ?? ""));
        if (carried) tokens.push(...tokensOf(carried.href));
      }
    }
  };
  const walk = (block: Node) => {
    if (block.type === "atlasEmbed")
      tokens.push(`embed:${(block.props as { yaml: string }).yaml.trim()}`);
    else if (block.type === "rawMarkdown")
      tokens.push(...tokensOf((block.props as { source: string }).source));
    const content = block.content as
      { rows?: { cells: unknown[] }[] } | unknown[] | undefined;
    if (Array.isArray(content)) inlines(content);
    else if (content?.rows)
      for (const row of content.rows)
        for (const cell of row.cells)
          inlines(
            Array.isArray(cell)
              ? cell
              : (cell as { content?: unknown } | null)?.content,
          );
    for (const child of (block.children as Node[] | undefined) ?? [])
      walk(child);
  };
  blocks.forEach(walk);
  return tokens;
}

/**
 * The editor's blocks as the page's markdown, and what that markdown would lose
 * that the reader did not delete: every reference, image and embed of an
 * unchanged block and of what the changed blocks still show. A save with
 * anything missing is refused.
 */
export function checkedMarkdown(
  editor: WikiEditorType,
  map: SourceMap,
): { markdown: string; missing: string[] } {
  const { markdown, kept, changed } = written(editor, map);
  const expected = [
    ...kept.flatMap((k) => tokensOf(map.groups[k].text)),
    ...tokensOfBlocks(changed),
  ];
  const present = new Map<string, number>();
  for (const token of tokensOf(markdown))
    present.set(token, (present.get(token) ?? 0) + 1);
  const missing: string[] = [];
  for (const token of expected) {
    const count = present.get(token) ?? 0;
    if (count > 0) present.set(token, count - 1);
    else missing.push(token.replace(/^embed:/, ""));
  }
  return { markdown, missing };
}
