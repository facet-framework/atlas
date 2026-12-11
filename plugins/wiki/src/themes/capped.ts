/**
 * Long lists of pages (backlinks, mentions, a category's pages) show their first few
 * and a button for the rest. The rest opens in place a step at a time, so no list
 * draws more than about a hundred rows at once.
 *
 * @facet: customization/documents/wiki-plugin
 * @facet-role: related
 */
import { useState } from "react";

export const CAP_FIRST = 6;
export const CAP_STEP = 50;

export function useCapped<T>(list: T[], first = CAP_FIRST, step = CAP_STEP) {
  const [shown, setShown] = useState(first);
  const visible = list.slice(0, shown);
  return {
    visible,
    /** How many are not shown yet. */
    rest: list.length - visible.length,
    /** True before the reader asked for more: the button reads "All n". */
    folded: shown === first,
    more: () => setShown((current) => current + step),
  };
}

/** A long list shown a page at a time (a history of 140 versions draws 30). */
export function usePaged<T>(list: T[], size = 30) {
  const [page, setPage] = useState(0);
  const pages = Math.max(1, Math.ceil(list.length / size));
  const at = Math.min(page, pages - 1);
  const start = at * size;
  return {
    visible: list.slice(start, start + size),
    /** Index in `list` of the first visible item. */
    start,
    end: Math.min(list.length, start + size),
    page: at,
    pages,
    next: () => setPage(Math.min(pages - 1, at + 1)),
    previous: () => setPage(Math.max(0, at - 1)),
  };
}
