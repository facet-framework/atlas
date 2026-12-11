/**
 * The wiki as both layouts read it, built from the real `WikiModel` and the
 * running corpus. The layouts are presentational: they get pages, records,
 * terms and links from here and never reach into the model or the registry
 * themselves.
 *
 * A page's body is the wiki's own markdown (`wiki/markdown.ts`), every block
 * with an id so a margin note can stand beside the block that mentions it,
 * and every `atlas:` reference resolved once through `resolveRef`: a jump with
 * what it resolved to, or dead with the reason. Embeds stay `atlas` fences and
 * are drawn by `wiki/Embed.tsx`.
 *
 * What is not measured stays absent. A page without `reviewed` has no date, a
 * page without `owner` no author, and nothing here makes either up. History is
 * not part of this view: it is read from the host when a page asks for it.
 *
 * The indexes (backlinks, mentions, search rows, newest first) are built once
 * per model and corpus, so every surface stays fast at hundreds of pages.
 *
 * @facet: customization/documents/wiki-plugin
 * @facet-role: primary
 */

import { createContext, useContext } from "react";
import type {
  DerivedFeature,
  DerivedScenario,
} from "../../../../frontend/src/plugin/components";
import type { WikiModel, WikiPage as ModelPage } from "../model/model";
import { WikiAddress } from "../model/address";
import {
  pageRefs,
  resolveEmbed,
  resolveRef,
  type Corpus,
  type RefTarget,
} from "../wiki/citations";
import {
  parsePage,
  type WikiBlock as MdBlock,
  type WikiInline as MdInline,
} from "../wiki/markdown";

/* Types ------------------------------------------------------------------------------ */

/** A page's state as its front matter says it; `unknown` keeps the raw value. */
export type PageStatus =
  "draft" | "maintained" | "reviewed" | "outdated" | "unknown";

export type ViewInline =
  | { kind: "text"; text: string }
  | { kind: "strong"; text: string }
  | { kind: "em"; text: string }
  | { kind: "code"; text: string }
  /** An ordinary web link the reader may follow. */
  | { kind: "link"; text: string; href: string }
  /** A link with a scheme nobody allowed: shown, never followed. */
  | { kind: "unsafe"; text: string; href: string }
  /** A wiki page; `path` is null when the page does not exist, `why` says so. */
  | {
      kind: "wiki";
      label: string;
      target: string;
      address: string;
      path: string | null;
      why?: string;
    }
  | { kind: "record"; label: string; target: string; id: string }
  | {
      kind: "scenario";
      label: string;
      target: string;
      record: string;
      scenario: string;
    }
  | { kind: "term"; label: string; target: string; term: string }
  /** An anchor, file, content kind or role: a jump without a note of its own. */
  | {
      kind: "ref";
      label: string;
      target: string;
      jump: RefTarget;
      note: string | null;
    }
  /** A reference that resolves to nothing, with the reason. */
  | { kind: "dead"; label: string; target: string; why: string };

export type ViewListItem = { inlines: ViewInline[]; blocks: ViewBlock[] };

export type ViewBlock =
  | {
      kind: "heading";
      id: string;
      level: 2 | 3 | 4;
      text: string;
      inlines: ViewInline[];
      step: number | null;
    }
  | { kind: "paragraph"; id: string; inlines: ViewInline[] }
  | { kind: "list"; id: string; ordered: boolean; items: ViewListItem[] }
  | {
      kind: "callout";
      id: string;
      tone: "info" | "warn";
      inlines: ViewInline[];
    }
  | { kind: "quote"; id: string; inlines: ViewInline[] }
  | { kind: "code"; id: string; language: string; code: string }
  | {
      kind: "table";
      id: string;
      head: ViewInline[][];
      rows: ViewInline[][][];
    }
  /** An `atlas` fence; `record` is the record it computes over, when it names one. */
  | { kind: "embed"; id: string; yaml: string; record: string | null }
  | { kind: "rule"; id: string };

export type Page = {
  /** The page's path under the wiki directory, `.md` included: its id. */
  path: string;
  /** The host's address, `wiki:<path without .md>`. */
  address: string;
  /** What an `atlas:wiki/` reference to this page writes after the kind. */
  linkTarget: string;
  title: string;
  /** False when the front matter names no title and the path stands in. */
  titled: boolean;
  /** The area (the first folder) the layouts group by; `""` for the wiki's root. */
  category: string;
  /** The folders between the area and the page. */
  group: string;
  /** The front matter's category, as written. */
  kind: string | null;
  status: PageStatus;
  /** The status as written, when it is none of the known ones. */
  rawStatus?: string;
  tags: string[];
  /** `reviewed:` from the front matter; null when nobody confirmed the page. */
  updatedAt: string | null;
  /** `owner.team` from the front matter; null when the page names none. */
  author: string | null;
  words: number;
  excerpt: string;
  /** `records:` from the front matter. */
  records: string[];
  /** Mirrored to Confluence (`mirror:` in the front matter). */
  mirrored: boolean;
  tooDeep: boolean;
  /** References in the prose that resolve to nothing. */
  dead: number;
  blocks: ViewBlock[];
  source: ModelPage;
};

export type RecordScenario = {
  id: string;
  /** Given, when, then as one sentence. */
  text: string;
  proven: boolean;
  state: DerivedScenario["state"];
};

export type Rec = {
  id: string;
  /** The declared label, or the id's last segment. */
  label: string;
  summary: string;
  lifecycle: string;
  scenarios: RecordScenario[];
  /** Claims a test names, over all claims (declared defects left out). */
  proven: number;
  total: number;
};

export type Term = { term: string; definition: string };

export type Category = {
  key: string;
  label: string;
  /** Declared in `wiki.yaml`; an undeclared folder keeps its pages. */
  declared: boolean;
  purpose: string | null;
};

export type Wiki = {
  pages: Page[];
  categories: Category[];
  records: Rec[];
  terms: Term[];
  model: WikiModel;
  k: Corpus;
};

/* Building ----------------------------------------------------------------------------- */

const WIKI_STATUS = new Set(["draft", "maintained", "reviewed", "outdated"]);

/**
 * A page's state. The front-matter reader drops a value it does not know, so
 * the raw `status:` line is read here: an unknown value is shown as written,
 * and a page without one is `unknown`, never a draft nobody chose.
 */
export function statusOf(page: Pick<ModelPage, "front" | "raw">): {
  status: PageStatus;
  rawStatus?: string;
} {
  const known = page.front.status ?? "";
  if (WIKI_STATUS.has(known)) return { status: known as PageStatus };
  const head = /^---\r?\n([\s\S]*?)\r?\n---/.exec(page.raw)?.[1] ?? "";
  const raw = /^status:[ \t]*(.*)$/m
    .exec(head)?.[1]
    ?.trim()
    .replace(/^["']|["']$/g, "");
  return raw ? { status: "unknown", rawStatus: raw } : { status: "unknown" };
}

/** `wiki:a/b` → `a/b`, what an `atlas:wiki/` reference names. */
export const linkTargetOf = (address: string) => address.replace(/^wiki:/, "");

const plainOf = (inlines: ViewInline[]) =>
  inlines
    .map((inline) => ("text" in inline ? inline.text : inline.label))
    .join("");

function viewInlines(parts: MdInline[], k: Corpus): ViewInline[] {
  return parts.map((part): ViewInline => {
    switch (part.kind) {
      case "atlas":
        return viewRef(part.text, part.target, k);
      case "link":
        return { kind: "link", text: part.text, href: part.href };
      case "unsafe":
        return { kind: "unsafe", text: part.text, href: part.href };
      case "strong":
      case "em":
      case "code":
        return { kind: part.kind, text: part.text };
      default:
        return { kind: "text", text: part.text };
    }
  });
}

/** One `atlas:` reference, resolved against the corpus. */
export function viewRef(label: string, target: string, k: Corpus): ViewInline {
  const ref = resolveRef(target, k);
  if (ref.kind === "wiki") {
    const rest = target.slice(target.indexOf("/") + 1);
    const address = WikiAddress(rest);
    const page = k.wiki?.byAddress(address);
    return ref.dead
      ? { kind: "wiki", label, target, address, path: null, why: ref.why }
      : { kind: "wiki", label, target, address, path: page?.path ?? null };
  }
  if (ref.dead) return { kind: "dead", label, target, why: ref.why };
  switch (ref.jump.to) {
    case "record":
      return { kind: "record", label, target, id: ref.jump.id };
    case "promise":
      return {
        kind: "scenario",
        label,
        target,
        record: ref.jump.id,
        scenario: ref.jump.sid,
      };
    case "term":
      return { kind: "term", label, target, term: ref.jump.term };
    default:
      return { kind: "ref", label, target, jump: ref.jump, note: ref.note };
  }
}

/** The record an `atlas` fence computes over, when it names exactly one. */
function embedRecord(yaml: string, k: Corpus): string | null {
  const embed = resolveEmbed(yaml, k);
  if (embed.dead) return null;
  const pick = embed.pick;
  return pick.over === "record" || pick.over === "promise" ? pick.f.id : null;
}

function slugOf(text: string): string {
  return (
    text
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "section"
  );
}

/** The real markdown blocks of a body, with ids and resolved references. */
export function viewBlocks(
  body: string,
  category: string | null | undefined,
  k: Corpus,
): ViewBlock[] {
  const used = new Set<string>();
  let count = 0;
  const idFor = (base: string) => {
    let id = base;
    for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
    used.add(id);
    return id;
  };
  const next = (prefix: string) => idFor(`${prefix}${++count}`);
  const convert = (blocks: MdBlock[]): ViewBlock[] =>
    blocks.map((block): ViewBlock => {
      switch (block.kind) {
        case "heading": {
          const inlines = viewInlines(block.inline, k);
          const text = plainOf(inlines);
          return {
            kind: "heading",
            id: idFor(slugOf(text)),
            level: Math.min(4, Math.max(2, block.level)) as 2 | 3 | 4,
            text,
            inlines,
            step: block.step,
          };
        }
        case "paragraph":
          return {
            kind: "paragraph",
            id: next("p"),
            inlines: viewInlines(block.inline, k),
          };
        case "quote":
          return {
            kind: "quote",
            id: next("q"),
            inlines: viewInlines(block.inline, k),
          };
        case "callout":
          return {
            kind: "callout",
            id: next("c"),
            tone: block.tone,
            inlines: viewInlines(block.inline, k),
          };
        case "list":
          return {
            kind: "list",
            id: next("l"),
            ordered: block.ordered,
            items: block.items.map((item) => ({
              inlines: viewInlines(item.inline, k),
              blocks: convert(item.blocks),
            })),
          };
        case "code":
          return {
            kind: "code",
            id: next("k"),
            language: block.language,
            code: block.text,
          };
        case "table":
          return {
            kind: "table",
            id: next("t"),
            head: block.head.map((cell) => viewInlines(cell, k)),
            rows: block.rows.map((row) =>
              row.map((cell) => viewInlines(cell, k)),
            ),
          };
        case "embed":
          return {
            kind: "embed",
            id: next("e"),
            yaml: block.yaml,
            record: embedRecord(block.yaml, k),
          };
        case "rule":
          return { kind: "rule", id: next("r") };
      }
    });
  return convert(parsePage(body, category));
}

/** The record as the layouts draw it. */
export function viewRecord(f: DerivedFeature): Rec {
  const scenarios = f.scen.map((s): RecordScenario => ({
    id: s.id,
    text: [s.given, s.when, s.then]
      .map((part, i) => (part ? `${["Given", "when", "then"][i]} ${part}` : ""))
      .filter(Boolean)
      .join(" "),
    proven: s.state === "ok",
    state: s.state,
  }));
  return {
    id: f.id,
    label: f.rec.declaredLabel ?? f.id.split("/").pop() ?? f.id,
    summary: f.summary,
    lifecycle: f.life,
    scenarios,
    proven: f.proven,
    total: f.claims,
  };
}

function viewPage(p: ModelPage, k: Corpus): Page {
  const blocks = viewBlocks(p.body, p.front.category, k);
  const refs = pageRefs(parsePage(p.body, p.front.category), p.records, k);
  return {
    path: p.path,
    address: p.address,
    linkTarget: linkTargetOf(p.address),
    title: p.title,
    titled: p.titled,
    category: p.path.includes("/") ? p.area : "",
    group: p.group,
    kind: p.front.category ?? null,
    ...statusOf(p),
    tags: p.tags,
    updatedAt: p.front.reviewed ?? null,
    author: p.front.owner?.team ?? null,
    words: p.body.split(/\s+/).filter(Boolean).length,
    excerpt: p.summary,
    records: p.records,
    mirrored: !!p.front.mirror && Object.keys(p.front.mirror).length > 0,
    tooDeep: p.tooDeep,
    dead: refs.dead.length,
    blocks,
    source: p,
  };
}

const built = new WeakMap<WikiModel, WeakMap<Corpus, Wiki>>();

/**
 * The wiki of one model and corpus, built once. `rootLabel` names the pages
 * that stand directly in the wiki directory.
 */
export function buildView(k: Corpus, rootLabel: string): Wiki {
  const model = k.wiki;
  if (!model) throw new Error("buildView needs a wiki model");
  let byCorpus = built.get(model);
  if (!byCorpus) {
    byCorpus = new WeakMap();
    built.set(model, byCorpus);
  }
  const known = byCorpus.get(k);
  if (known) return known;
  const pages = model.pages.map((p) => viewPage(p, k));
  const keys = new Set(pages.map((p) => p.category));
  const categories: Category[] = [
    ...(keys.has("")
      ? [{ key: "", label: rootLabel, declared: true, purpose: null }]
      : []),
    ...model.areas
      .filter((a) => keys.has(a.id))
      .map((a) => ({
        key: a.id,
        label: a.title ?? a.id,
        declared: a.state !== "undeclared",
        purpose: a.purpose,
      })),
  ];
  const wiki: Wiki = {
    pages,
    categories,
    records: k.v.M.map(viewRecord),
    terms: (k.v.glossary?.terms ?? []).map((g) => ({
      term: g.term,
      definition: g.definition,
    })),
    model,
    k,
  };
  byCorpus.set(k, wiki);
  return wiki;
}

export const WikiContext = createContext<Wiki | null>(null);

export function useWiki(): Wiki {
  const wiki = useContext(WikiContext);
  if (!wiki) throw new Error("useWiki outside the WikiContext");
  return wiki;
}

/* Walking a page ----------------------------------------------------------------------- */

/** The inlines of a block that carries text, list items and table cells included. */
export function inlinesOfBlock(block: ViewBlock): ViewInline[] {
  switch (block.kind) {
    case "paragraph":
    case "callout":
    case "quote":
    case "heading":
      return block.inlines;
    case "list":
      return block.items.flatMap((item) => [
        ...item.inlines,
        ...item.blocks.flatMap(inlinesOfBlock),
      ]);
    case "table":
      return [...block.head.flat(), ...block.rows.flat(2)];
    default:
      return [];
  }
}

/** Headings of a page, for a table of contents. */
export function tocOfPage(
  page: Pick<Page, "blocks">,
): { id: string; label: string; level: 2 | 3 }[] {
  return page.blocks.flatMap((block) =>
    block.kind === "heading" && block.level <= 3
      ? [{ id: block.id, label: block.text, level: block.level as 2 | 3 }]
      : [],
  );
}

/** The plain text of a block. */
export function textOfBlock(block: ViewBlock): string {
  switch (block.kind) {
    case "heading":
      return block.text;
    case "code":
      return block.code;
    case "embed":
    case "rule":
      return "";
    default:
      return plainOf(inlinesOfBlock(block));
  }
}

/** Every record a page links, embeds, names a scenario of or lists in its front matter, once. */
export function recordsOfPage(wiki: Wiki, page: Page): Rec[] {
  const ids: string[] = [];
  for (const block of page.blocks) {
    if (block.kind === "embed" && block.record) ids.push(block.record);
    for (const inline of inlinesOfBlock(block)) {
      if (inline.kind === "record") ids.push(inline.id);
      if (inline.kind === "scenario") ids.push(inline.record);
    }
  }
  ids.push(...page.records);
  return [...new Set(ids)].flatMap((id) => {
    const record = wikiRecord(wiki, id);
    return record ? [record] : [];
  });
}

/** The wiki pages a page links to, live and dead. */
export function outlinksOf(
  page: Page,
): Extract<ViewInline, { kind: "wiki" }>[] {
  return page.blocks.flatMap((block) =>
    inlinesOfBlock(block).filter(
      (inline): inline is Extract<ViewInline, { kind: "wiki" }> =>
        inline.kind === "wiki",
    ),
  );
}

/* Indexes -------------------------------------------------------------------------------- */

type SearchRow = {
  page: Page;
  title: string;
  titleWords: string[];
  where: string;
  excerpt: string;
  body: string;
  time: number;
};

type Index = {
  byPath: Map<string, Page>;
  byAddress: Map<string, Page>;
  records: Map<string, Rec>;
  terms: Map<string, Term>;
  byCategory: Map<string, Page[]>;
  backlinks: Map<string, Page[]>;
  mentions: Map<string, Page[]>;
  uses: Map<string, Page[]>;
  newest: Page[];
  rows: SearchRow[];
};

const indexes = new WeakMap<Wiki, Index>();

const push = <K, V>(map: Map<K, V[]>, key: K, value: V) => {
  const list = map.get(key);
  if (!list) map.set(key, [value]);
  else if (list[list.length - 1] !== value) list.push(value);
};

/** When a page was last confirmed, for ordering; an unconfirmed page sorts last. */
export const timeOf = (page: Page) =>
  page.updatedAt ? Date.parse(page.updatedAt) || 0 : 0;
/** Newest first; equal dates by title. */
export const newestFirst = (a: Page, b: Page) =>
  timeOf(b) - timeOf(a) || a.title.localeCompare(b.title);

function indexOf(wiki: Wiki): Index {
  const known = indexes.get(wiki);
  if (known) return known;
  const index: Index = {
    byPath: new Map(wiki.pages.map((page) => [page.path, page])),
    byAddress: new Map(wiki.pages.map((page) => [page.address, page])),
    records: new Map(wiki.records.map((record) => [record.id, record])),
    terms: new Map(wiki.terms.map((term) => [term.term, term])),
    byCategory: new Map(),
    backlinks: new Map(),
    mentions: new Map(),
    uses: new Map(),
    newest: [...wiki.pages].sort(newestFirst),
    rows: [],
  };
  for (const page of wiki.pages) {
    push(index.byCategory, page.category, page);
    for (const id of page.records) push(index.mentions, id, page);
    for (const block of page.blocks) {
      if (block.kind === "embed" && block.record)
        push(index.mentions, block.record, page);
      for (const inline of inlinesOfBlock(block)) {
        if (inline.kind === "wiki" && inline.path && inline.path !== page.path)
          push(index.backlinks, inline.path, page);
        if (inline.kind === "record") push(index.mentions, inline.id, page);
        if (inline.kind === "scenario")
          push(index.mentions, inline.record, page);
        if (inline.kind === "term") push(index.uses, inline.term, page);
      }
    }
    const title = page.title.toLowerCase();
    index.rows.push({
      page,
      title,
      titleWords: title.split(/[^\p{L}\p{N}]+/u).filter(Boolean),
      where: `${page.path} ${page.tags.join(" ")}`.toLowerCase(),
      excerpt: page.excerpt.toLowerCase(),
      body: page.blocks.map(textOfBlock).join(" ").toLowerCase(),
      time: timeOf(page),
    });
  }
  for (const [key, list] of index.mentions)
    index.mentions.set(key, [...new Set(list)]);
  for (const list of index.byCategory.values())
    list.sort((a, b) => a.path.localeCompare(b.path));
  indexes.set(wiki, index);
  return index;
}

export const wikiPage = (wiki: Wiki, path: string) =>
  indexOf(wiki).byPath.get(path);
export const pageByAddress = (wiki: Wiki, address: string) =>
  indexOf(wiki).byAddress.get(address);
export const wikiRecord = (wiki: Wiki, id: string) =>
  indexOf(wiki).records.get(id);
export const wikiTerm = (wiki: Wiki, term: string) =>
  indexOf(wiki).terms.get(term);
/** A scenario of a record, with its record. */
export function wikiScenario(
  wiki: Wiki,
  record: string,
  scenario: string,
): { record: Rec; scenario: RecordScenario } | undefined {
  const owner = wikiRecord(wiki, record);
  const found = owner?.scenarios.find((s) => s.id === scenario);
  return owner && found ? { record: owner, scenario: found } : undefined;
}
/** Pages of a category, by path, so folders stay together. */
export const pagesOf = (wiki: Wiki, category: string) =>
  indexOf(wiki).byCategory.get(category) ?? [];
/** Pages that link to `path`, newest first. */
export const backlinksIn = (wiki: Wiki, path: string) =>
  [...(indexOf(wiki).backlinks.get(path) ?? [])].sort(newestFirst);
/** Pages that link, embed or list a record, newest first. */
export const mentionsIn = (wiki: Wiki, record: string) =>
  [...(indexOf(wiki).mentions.get(record) ?? [])].sort(newestFirst);
/** Pages that link a glossary term, newest first. */
export const usesIn = (wiki: Wiki, term: string) =>
  [...(indexOf(wiki).uses.get(term) ?? [])].sort(newestFirst);
/** The pages confirmed most recently, newest first. */
export const recentIn = (wiki: Wiki, count: number) =>
  indexOf(wiki).newest.slice(0, count);

export type RankedPage = {
  page: Page;
  score: number;
  /** Where the best match sits, for the hit's second line. */
  field: "title" | "where" | "excerpt" | "body";
};

const FIELD_SCORE = { prefix: 16, title: 10, where: 4, excerpt: 2, body: 1 };

/**
 * Pages that hold every word of `query`, best first: a title word that starts
 * with the query word scores highest, then a title that contains it, then the
 * path or a tag, then the summary, then the body. Every word must match
 * somewhere. Equal scores keep the most recently confirmed page first.
 */
export function rankPages(wiki: Wiki, query: string): RankedPage[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const hits: (RankedPage & { time: number })[] = [];
  for (const row of indexOf(wiki).rows) {
    let score = 0;
    let best: RankedPage["field"] = "body";
    let ok = true;
    for (const word of words) {
      if (row.titleWords.some((w) => w.startsWith(word))) {
        score += FIELD_SCORE.prefix;
        best = "title";
      } else if (row.title.includes(word)) {
        score += FIELD_SCORE.title;
        best = "title";
      } else if (row.where.includes(word)) {
        score += FIELD_SCORE.where;
        if (best !== "title") best = "where";
      } else if (row.excerpt.includes(word)) {
        score += FIELD_SCORE.excerpt;
        if (best === "body") best = "excerpt";
      } else if (row.body.includes(word)) {
        score += FIELD_SCORE.body;
      } else {
        ok = false;
        break;
      }
    }
    if (ok) hits.push({ page: row.page, score, field: best, time: row.time });
  }
  return hits
    .sort(
      (a, b) =>
        b.score - a.score ||
        b.time - a.time ||
        a.page.title.localeCompare(b.page.title),
    )
    .map(({ page, score, field }) => ({ page, score, field }));
}

/** Records whose id, label or summary hold every word of `query`, id matches first. */
export function rankRecords(wiki: Wiki, query: string): Rec[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const scored = wiki.records.flatMap((record) => {
    const id = `${record.id} ${record.label}`.toLowerCase();
    const summary = record.summary.toLowerCase();
    let score = 0;
    for (const word of words) {
      if (id.includes(word)) score += 4;
      else if (summary.includes(word)) score += 1;
      else return [];
    }
    return [{ record, score }];
  });
  return scored.sort((a, b) => b.score - a.score).map(({ record }) => record);
}

/** A page that is not written yet, while it is being written. */
export function blankPage(path: string): Page {
  const name = (path.split("/").pop() ?? path).replace(/\.md$/, "");
  const address = WikiAddress(path);
  return {
    path,
    address,
    linkTarget: linkTargetOf(address),
    title: name.charAt(0).toUpperCase() + name.slice(1).replace(/-/g, " "),
    titled: false,
    category: path.includes("/") ? (path.split("/")[0] ?? "") : "",
    group: "",
    kind: null,
    status: "draft",
    tags: [],
    updatedAt: null,
    author: null,
    words: 0,
    excerpt: "",
    records: [],
    mirrored: false,
    tooDeep: false,
    dead: 0,
    blocks: [],
    source: {
      path,
      address,
      area: path.split("/")[0] ?? "",
      group: "",
      slug: name,
      title: name,
      titled: false,
      summary: "",
      front: {},
      body: "",
      raw: "",
      tags: [],
      records: [],
      isIndex: false,
      tooDeep: false,
    },
  };
}
