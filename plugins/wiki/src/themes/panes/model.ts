/**
 * The Panes trail and how its panes share the width.
 *
 * Reading a wiki is following links. Each link opens its target as the next pane and
 * drops everything after the pane it was clicked in, so the open panes are always one
 * path (a trail), never a heap of tabs. The wiki index is pane 0 and never closes.
 *
 * @facet: customization/documents/wiki-plugin
 * @facet-role: related
 */
import { WikiAddress } from "../../model/address";
import type { PageFilter } from "../category";
import {
  mentionsIn,
  outlinksOf,
  usesIn,
  wikiPage,
  wikiRecord,
  type Page,
  type Wiki,
} from "../view";

export {
  WikiContext,
  useWiki,
  wikiPage,
  newestFirst,
  type Wiki,
} from "../view";

export {
  filterCounts,
  hasBrokenLink,
  matchesFilter,
  type PageFilter,
} from "../category";

export type PaneTarget =
  | { kind: "page"; id: string }
  | { kind: "record"; id: string }
  | { kind: "term"; id: string }
  | { kind: "missing"; id: string; label: string }
  /** A category as a full list; `filter` is the status chip it opened with. */
  | { kind: "category"; id: string; filter?: PageFilter };

export type TrailItem = PaneTarget & {
  /** The link in the previous pane that opened this one; it stays marked while open. */
  opener?: string;
};

export const targetKey = (target: PaneTarget) => `${target.kind}:${target.id}`;

/** A wiki path as a pane: a page when it exists, the missing page otherwise. */
export function pageTarget(
  wiki: Wiki,
  path: string,
  label: string,
): PaneTarget {
  return wikiPage(wiki, path)
    ? { kind: "page", id: path }
    : { kind: "missing", id: path, label };
}

/**
 * The trail after opening `target` from pane `from` (0 is the index): everything after
 * `from` closes. Opening what is already the next pane keeps the trail as it is.
 */
export function openAfter(
  trail: TrailItem[],
  from: number,
  target: TrailItem,
): TrailItem[] {
  const next = trail[from];
  if (next && targetKey(next) === targetKey(target)) return trail;
  return [...trail.slice(0, from), target];
}

/* Widths -------------------------------------------------------------------- */

export const INDEX_WIDTH = 320;
export const SPINE_WIDTH = 56;
/** Spines drawn at most; older ones fold into the "+n" spine. */
export const MAX_SPINES = 6;
export const PAGE_WIDTH = 680;
export const TERM_WIDTH = 440;
/** The newest pane takes the free width up to this, so a single page reads wide. */
export const LAST_MAX = 1280;
/** Below this the panes become a card stack. */
export const STACK_BELOW = 768;

export type PaneLayout = {
  width: number;
  full: number;
  spine: boolean;
  /** Folded into the "+n" spine before it; not drawn. */
  hidden?: boolean;
  /** A spine that stands for itself and the hidden panes after it. */
  stands?: number;
};

function fullWidth(kind: "index" | PaneTarget["kind"]) {
  if (kind === "index") return INDEX_WIDTH;
  if (kind === "term") return TERM_WIDTH;
  return PAGE_WIDTH;
}

/**
 * How wide each pane is in a row `available` px wide. The newest pane and the focused
 * one stay open; older panes fold into spines, oldest first, until the row fits. When
 * even the spines do not fit, the oldest spines after the index fold into one "+n"
 * spine, so a long trail never runs wider than the row. The newest pane takes the
 * width left over, and the index alone fills the row (the wiki's home). `gap` is the
 * space between two drawn panes.
 */
export function layoutPanes(
  kinds: ("index" | PaneTarget["kind"])[],
  focus: number,
  available: number,
  gap = 0,
): PaneLayout[] {
  const last = kinds.length - 1;
  if (last === 0) return [{ width: available, full: available, spine: false }];
  const full: number[] = kinds.map(fullWidth);
  const spine = kinds.map(() => false);
  const hidden = kinds.map(() => false);
  const total = () =>
    full.reduce(
      (sum, w, i) =>
        hidden[i] ? sum : sum + (spine[i] ? SPINE_WIDTH : w) + (i ? gap : 0),
      0,
    );
  for (let i = 0; i < last && total() > available; i += 1) {
    if (i !== focus) spine[i] = true;
  }
  // The spine at 1 stays as "+n"; the ones after it fold into it, oldest first.
  const stands = kinds.map(() => 1);
  // A row of many spines reads as noise long before it runs out of width.
  const spines = () => spine.filter((on, i) => on && !hidden[i]).length;
  for (
    let i = 2;
    i < last && (total() > available || spines() > MAX_SPINES);
    i += 1
  ) {
    if (!spine[i] || !spine[1]) break;
    hidden[i] = true;
    stands[1] += 1;
  }
  const spare = Math.max(0, available - total());
  const lastFull = Math.min(Math.max(full[last], full[last] + spare), LAST_MAX);
  full[last] = kinds[last] === "term" ? full[last] : lastFull;
  return kinds.map((_, i) => ({
    full: full[i],
    spine: spine[i],
    width: hidden[i] ? 0 : spine[i] ? SPINE_WIDTH : full[i],
    hidden: hidden[i] || undefined,
    stands: stands[i] > 1 ? stands[i] : undefined,
  }));
}

/* Derived data ---------------------------------------------------------------- */

/** Pages that link or embed a record, newest first. */
export const mentionsOf = (wiki: Wiki, record: string) =>
  mentionsIn(wiki, record);

/** Pages that use a glossary term, newest first. */
export const usesOf = (wiki: Wiki, term: string) => usesIn(wiki, term);

/** Pages that link to a page nobody wrote at `path`. */
export function brokenFrom(wiki: Wiki, path: string): Page[] {
  const address = WikiAddress(path);
  return wiki.pages.filter((page) =>
    outlinksOf(page).some((link) => !link.path && link.address === address),
  );
}

export function provenOf(
  wiki: Wiki,
  id: string,
): { proven: number; total: number } {
  const record = wikiRecord(wiki, id);
  return { proven: record?.proven ?? 0, total: record?.total ?? 0 };
}

/**
 * A category's colour mark: one series colour per category in the order the
 * wiki declares them, never an intent. facet-ui has four series colours, so
 * they repeat; the mark is a second cue beside the name, never the only one.
 */
export function categorySeries(wiki: Wiki, key: string): string {
  const at = Math.max(
    0,
    wiki.categories.findIndex((category) => category.key === key),
  );
  return `var(--t-series-${(at % 4) + 1})`;
}
