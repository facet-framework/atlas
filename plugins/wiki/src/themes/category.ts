/**
 * A category's pages as both layouts list them: filtered by status and by typed words,
 * sorted by title or by date, grouped by folder (nested paths become sub-headings),
 * and cut to a number of rows, so a category of 150 pages draws a screenful. Folders
 * of a large category start folded with their counts; typing opens every folder.
 *
 * @facet: customization/documents/wiki-plugin
 * @facet-role: related
 */
import { useMemo, useState } from "react";
import { pagesOf, type Page, type Wiki } from "./view";

/** What the status chips filter by: two statuses, and references that lead nowhere. */
export type PageFilter = "draft" | "outdated" | "broken";
export type SortKey = "title" | "updated";
export type Sort = { by: SortKey; dir: "asc" | "desc" };

/** Rows a category list draws before "Show more"; a list this long gets a filter field. */
export const ROWS_FIRST = 60;
/** Above this many pages a category's folders start folded. */
export const FOLD_FROM = 40;

export const hasBrokenLink = (page: Page) => page.dead > 0;

export function matchesFilter(page: Page, filter: PageFilter | null) {
  if (!filter) return true;
  if (filter === "broken") return hasBrokenLink(page);
  return page.status === filter;
}

/** How many pages each filter keeps; a filter with no pages gets no chip. */
export function filterCounts(pages: Page[]): Record<PageFilter, number> {
  let draft = 0;
  let outdated = 0;
  let broken = 0;
  for (const page of pages) {
    if (page.status === "draft") draft += 1;
    if (page.status === "outdated") outdated += 1;
    if (hasBrokenLink(page)) broken += 1;
  }
  return { draft, outdated, broken };
}

/** `operations/runbooks/x.md` → `runbooks`; a page right in its area has no folder. */
export const folderOf = (page: Page) => page.group;

/** `runbooks/loan-service` → "Runbooks › Loan service". */
export const folderLabel = (folder: string) =>
  folder
    .split("/")
    .map((part) => {
      const words = part.replace(/-/g, " ");
      return words.charAt(0).toUpperCase() + words.slice(1);
    })
    .join(" › ");

export type Folder = {
  folder: string;
  /** Pages that pass the filter and the words, before the row cut. */
  total: number;
  pages: Page[];
  folded: boolean;
};

/** `*` lists every page of the wiki. */
export function pagesOfCategory(wiki: Wiki, id: string): Page[] {
  return id === "*" ? wiki.pages : pagesOf(wiki, id);
}

/** The state of one category list and what it draws. */
export function useCategoryList(
  wiki: Wiki,
  id: string,
  initialFilter: PageFilter | null = null,
) {
  const all = useMemo(() => pagesOfCategory(wiki, id), [wiki, id]);
  const [filter, setFilter] = useState<PageFilter | null>(initialFilter);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<Sort>({ by: "updated", dir: "desc" });
  const [limit, setLimit] = useState(ROWS_FIRST);
  // Folders the reader opened (in a large category) or closed (in a small one).
  const [toggled, setToggled] = useState<ReadonlySet<string>>(() => new Set());
  const counts = useMemo(() => filterCounts(all), [all]);
  const foldByDefault = all.length > FOLD_FROM;

  const view = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const kept = all.filter(
      (page) =>
        matchesFilter(page, filter) &&
        words.every(
          (word) =>
            page.title.toLowerCase().includes(word) || page.path.includes(word),
        ),
    );
    const factor = sort.dir === "asc" ? 1 : -1;
    kept.sort((a, b) =>
      sort.by === "title"
        ? factor * a.title.localeCompare(b.title)
        : factor * (a.updatedAt ?? "").localeCompare(b.updatedAt ?? "") ||
          a.title.localeCompare(b.title),
    );
    const byFolder = new Map<string, Page[]>();
    for (const page of kept) {
      const folder = folderOf(page);
      const list = byFolder.get(folder);
      if (list) list.push(page);
      else byFolder.set(folder, [page]);
    }
    const folders: Folder[] = [];
    let room = limit;
    for (const [folder, pages] of [...byFolder].sort(([a], [b]) =>
      a.localeCompare(b),
    )) {
      const folded =
        !!folder &&
        !words.length &&
        (foldByDefault ? !toggled.has(folder) : toggled.has(folder));
      const shown = folded ? [] : pages.slice(0, Math.max(0, room));
      room -= shown.length;
      folders.push({ folder, total: pages.length, pages: shown, folded });
    }
    const drawn = folders.reduce((sum, f) => sum + f.pages.length, 0);
    const open = folders.reduce((sum, f) => sum + (f.folded ? 0 : f.total), 0);
    return { folders, kept: kept.length, rest: open - drawn };
  }, [all, filter, query, sort, limit, toggled, foldByDefault]);

  return {
    all,
    counts,
    filter,
    setFilter: (next: PageFilter | null) => {
      setFilter(next);
      setLimit(ROWS_FIRST);
    },
    query,
    setQuery: (next: string) => {
      setQuery(next);
      setLimit(ROWS_FIRST);
    },
    sort,
    sortBy: (by: SortKey) =>
      setSort((current) =>
        current.by === by
          ? { by, dir: current.dir === "asc" ? "desc" : "asc" }
          : { by, dir: by === "title" ? "asc" : "desc" },
      ),
    toggleFolder: (folder: string) =>
      setToggled((current) => {
        const next = new Set(current);
        if (next.has(folder)) next.delete(folder);
        else next.add(folder);
        return next;
      }),
    showMore: () => setLimit((current) => current + ROWS_FIRST),
    ...view,
  };
}
