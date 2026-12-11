/**
 * What the Book derives from the wiki: the notes that stand in the margin beside
 * the block that mentions them, what to read next, the category routes, and
 * dates in the reader's language.
 *
 * @facet: customization/documents/wiki-plugin
 * @facet-role: related
 */

import { CATEGORY_ROUTE } from "../contract";
import type { PageFilter } from "../category";
import {
  backlinksIn,
  inlinesOfBlock,
  newestFirst,
  pagesOf,
  recentIn,
  wikiPage,
  wikiRecord,
  wikiTerm,
  type Page,
  type Rec,
  type Term,
  type ViewInline,
  type Wiki,
} from "../view";

/** One margin note. `block` is the block it stands beside. */
export type BookNote =
  | { id: string; block: string; kind: "record"; record: Rec }
  | { id: string; block: string; kind: "term"; term: Term }
  | { id: string; block: string; kind: "page"; page: Page }
  /** A reference that leads nowhere; `path` is the page a wiki link would create. */
  | {
      id: string;
      block: string;
      kind: "broken";
      path: string | null;
      label: string;
      why: string;
    };

/** The page a dead `atlas:wiki/` link names, as a path to write it at. */
export const pathOfAddress = (address: string) => {
  const rest = address.replace(/^wiki:/, "");
  return rest ? `${rest}.md` : null;
};

/** The note id an inline points at, or null for plain text. */
export function noteIdOf(inline: ViewInline): string | null {
  switch (inline.kind) {
    case "record":
      return `record:${inline.id}`;
    case "scenario":
      return `record:${inline.record}`;
    case "term":
      return `term:${inline.term}`;
    case "wiki":
      return inline.path ? `page:${inline.path}` : `broken:${inline.target}`;
    case "dead":
      return `broken:${inline.target}`;
    default:
      return null;
  }
}

/**
 * The notes of a page in reading order, each once, beside the first block that
 * mentions it. An embedded record without an inline mention gets its note beside
 * the embed. Links to the page itself are left out.
 */
export function notesOf(wiki: Wiki, page: Page): BookNote[] {
  const notes: BookNote[] = [];
  const seen = new Set<string>();
  const add = (note: BookNote) => {
    if (seen.has(note.id)) return;
    seen.add(note.id);
    notes.push(note);
  };
  for (const block of page.blocks) {
    if (block.kind === "embed") {
      const record = block.record ? wikiRecord(wiki, block.record) : undefined;
      if (record)
        add({
          id: `record:${record.id}`,
          block: block.id,
          kind: "record",
          record,
        });
      continue;
    }
    for (const inline of inlinesOfBlock(block)) {
      const id = noteIdOf(inline);
      if (!id) continue;
      if (inline.kind === "record" || inline.kind === "scenario") {
        const record = wikiRecord(
          wiki,
          inline.kind === "record" ? inline.id : inline.record,
        );
        if (record) add({ id, block: block.id, kind: "record", record });
      } else if (inline.kind === "term") {
        const term = wikiTerm(wiki, inline.term);
        if (term) add({ id, block: block.id, kind: "term", term });
      } else if (inline.kind === "wiki") {
        if (inline.path === page.path) continue;
        const target = inline.path ? wikiPage(wiki, inline.path) : undefined;
        if (target) add({ id, block: block.id, kind: "page", page: target });
        else
          add({
            id,
            block: block.id,
            kind: "broken",
            path: pathOfAddress(inline.address),
            label: inline.label,
            why: inline.why ?? "",
          });
      } else if (inline.kind === "dead") {
        add({
          id,
          block: block.id,
          kind: "broken",
          path: null,
          label: inline.label,
          why: inline.why,
        });
      }
    }
  }
  return notes;
}

/** Proven scenarios over all scenarios of a record. */
export function provenOf(record: Rec): { proven: number; total: number } {
  return { proven: record.proven, total: record.total };
}

const orders = new WeakMap<Wiki, Page[]>();
/** Every page in index order: category by category. */
function readingOrder(wiki: Wiki): Page[] {
  let order = orders.get(wiki);
  if (!order) {
    order = wiki.categories.flatMap((cat) => pagesOf(wiki, cat.key));
    orders.set(wiki, order);
  }
  return order;
}

/**
 * What to read after `page`: the first page it links to that the reader has not
 * just come from, else the next page in index order. A page already offered under
 * "Linked from" is never suggested again.
 */
export function nextReadOf(wiki: Wiki, page: Page, from?: string): Page | null {
  const listed = new Set(backlinksIn(wiki, page.path).map((p) => p.path));
  const READING_ORDER = readingOrder(wiki);
  const fits = (target: Page | undefined): target is Page =>
    !!target &&
    target.path !== page.path &&
    target.path !== from &&
    !listed.has(target.path);
  for (const block of page.blocks) {
    for (const inline of inlinesOfBlock(block)) {
      if (inline.kind !== "wiki" || !inline.path) continue;
      const target = wikiPage(wiki, inline.path);
      if (fits(target)) return target;
    }
  }
  const at = READING_ORDER.findIndex((p) => p.path === page.path);
  for (let step = 1; step < READING_ORDER.length; step++) {
    const target = READING_ORDER[(at + step) % READING_ORDER.length];
    if (fits(target)) return target;
  }
  return null;
}

/** The route of a category's page list; `*` lists every page. */
export const categoryRoute = (key: string, filter?: PageFilter | null) =>
  `${CATEGORY_ROUTE}${key}${filter ? `:${filter}` : ""}`;

/** A category route's key and filter, or null for a page path. */
export function parseCategoryRoute(
  path: string | null,
): { key: string; filter: PageFilter | null } | null {
  if (!path?.startsWith(CATEGORY_ROUTE)) return null;
  const [key, filter] = path.slice(CATEGORY_ROUTE.length).split(":");
  return { key, filter: (filter as PageFilter | undefined) ?? null };
}

/** The `count` most recently confirmed of `pages`. */
export const newestOf = (pages: Page[], count: number) =>
  [...pages].sort(newestFirst).slice(0, count);

/** Minutes of reading at 220 words a minute, at least one. */
export function minutesOf(page: Page): number {
  return Math.max(1, Math.round(page.words / 220));
}

/** "2 days ago", "last week" in `locale`. */
export function relativeTime(iso: string, locale: string): string {
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  const minutes = Math.round((Date.parse(iso) - Date.now()) / 60000);
  if (Math.abs(minutes) < 60) return rtf.format(minutes, "minute");
  const hours = Math.round(minutes / 60);
  if (Math.abs(hours) < 24) return rtf.format(hours, "hour");
  const days = Math.round(hours / 24);
  if (Math.abs(days) < 7) return rtf.format(days, "day");
  const weeks = Math.round(days / 7);
  if (Math.abs(weeks) < 5) return rtf.format(weeks, "week");
  const months = Math.round(days / 30);
  if (Math.abs(months) < 12) return rtf.format(months, "month");
  return rtf.format(Math.round(days / 365), "year");
}

/** "9 Dec 2026" in `locale`. */
export function shortDate(iso: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(new Date(iso));
}

/** The pages confirmed most recently, newest first; pages without a date are left out. */
export const recentlyChanged = (wiki: Wiki, count: number): Page[] =>
  recentIn(wiki, count).filter((page) => page.updatedAt);

/** Splits a Given/When/Then sentence into its keywords and their clauses. */
export function stepsOf(text: string): { keyword: string; clause: string }[] {
  const parts = text.split(/\b(Given|when|then)\b/).filter(Boolean);
  const steps: { keyword: string; clause: string }[] = [];
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (/^(Given|when|then)$/.test(part)) {
      steps.push({
        keyword: part.toLowerCase(),
        clause: (parts[i + 1] ?? "").trim(),
      });
      i++;
    } else if (part.trim()) {
      steps.push({ keyword: "", clause: part.trim() });
    }
  }
  return steps;
}
