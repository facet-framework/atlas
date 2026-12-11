/**
 * What the wiki search shows, for both layouts: ranked hits grouped by category with
 * the number of hits in each, shown a page of `SEARCH_PAGE` hits at a time, so a
 * query that matches 300 pages draws ten rows. With no query it shows the pages read
 * last and then the pages changed last.
 *
 * @facet: customization/documents/wiki-plugin
 * @facet-role: related
 */
import {
  rankPages,
  rankRecords,
  recentIn,
  wikiPage,
  type RankedPage,
  type Page,
  type Rec,
  type Wiki,
} from "./view";

export const SEARCH_PAGE = 10;
/** Pages offered with an empty query. */
const RECENT = 8;

export type SearchItem =
  | { kind: "page"; page: Page; field: RankedPage["field"] }
  | { kind: "record"; record: Rec };

/** `key` is a category key, `"recent"` or `"records"`. */
export type SearchGroup = { key: string; count: number; items: SearchItem[] };

export type SearchRow =
  | { kind: "group"; key: string; count: number }
  | { kind: "item"; item: SearchItem; index: number };

export type SearchResult = {
  groups: SearchGroup[];
  /** Every hit, in the order the list shows them. */
  items: SearchItem[];
};

export function searchWiki(
  wiki: Wiki,
  query: string,
  {
    recent = [],
    records = false,
  }: { recent?: readonly string[]; records?: boolean } = {},
): SearchResult {
  if (!query.trim()) {
    const read = recent.flatMap((path) => {
      const page = wikiPage(wiki, path);
      return page ? [page] : [];
    });
    const pages = [
      ...read,
      ...recentIn(wiki, RECENT + read.length).filter(
        (page) => !read.includes(page),
      ),
    ].slice(0, RECENT);
    const items: SearchItem[] = pages.map((page) => ({
      kind: "page",
      page,
      field: "excerpt",
    }));
    return { groups: [{ key: "recent", count: items.length, items }], items };
  }
  const byCategory = new Map<string, SearchItem[]>();
  for (const hit of rankPages(wiki, query)) {
    const list = byCategory.get(hit.page.category) ?? [];
    list.push({ kind: "page", page: hit.page, field: hit.field });
    byCategory.set(hit.page.category, list);
  }
  const groups: SearchGroup[] = [...byCategory].map(([key, items]) => ({
    key,
    count: items.length,
    items,
  }));
  if (records) {
    const found = rankRecords(wiki, query).map((record): SearchItem => ({
      kind: "record",
      record,
    }));
    if (found.length)
      groups.push({ key: "records", count: found.length, items: found });
  }
  return { groups, items: groups.flatMap((group) => group.items) };
}

/** The rows of one page of hits: each group's heading before its first hit there. */
export function rowsOfPage(result: SearchResult, page: number): SearchRow[] {
  const start = page * SEARCH_PAGE;
  const end = start + SEARCH_PAGE;
  const rows: SearchRow[] = [];
  let index = 0;
  for (const group of result.groups) {
    let headed = false;
    for (const item of group.items) {
      if (index >= start && index < end) {
        if (!headed)
          rows.push({ kind: "group", key: group.key, count: group.count });
        headed = true;
        rows.push({ kind: "item", item, index });
      }
      index += 1;
      if (index >= end) return rows;
    }
  }
  return rows;
}

export const pageCountOf = (result: SearchResult) =>
  Math.max(1, Math.ceil(result.items.length / SEARCH_PAGE));

/** Where a key moves the active hit: arrows step (and turn the page), Page keys page. */
export function moveActive(
  key: string,
  active: number,
  total: number,
): number | null {
  if (!total) return null;
  switch (key) {
    case "ArrowDown":
      return (active + 1) % total;
    case "ArrowUp":
      return (active - 1 + total) % total;
    case "PageDown":
      return Math.min(
        total - 1,
        (Math.floor(active / SEARCH_PAGE) + 1) * SEARCH_PAGE,
      );
    case "PageUp":
      return Math.max(0, (Math.floor(active / SEARCH_PAGE) - 1) * SEARCH_PAGE);
    default:
      return null;
  }
}
