/**
 * The Book's labels in the active Atlas language, a category's name as the wiki
 * declares it, and numbers.
 *
 * @facet: customization/documents/wiki-plugin
 * @facet-role: related
 */

import { useMemo } from "react";
import { useText } from "../../../../../frontend/src/plugin/components";
import { useWiki } from "../view";

export type BookText = {
  locale: string;
  t: (key: string, params?: Record<string, string | number>) => string;
  /** A category's name, as `wiki.yaml` declares it. */
  cat: (key: string) => string;
  /** A number in the active language. */
  num: (n: number) => string;
};

/** The Book's labels in the active Atlas language. */
export function useBookText(): BookText {
  const { locale, t, number } = useText();
  const wiki = useWiki();
  return useMemo(
    () => ({
      locale,
      t: (key, params) => t(key, params),
      cat: (key) =>
        wiki.categories.find((category) => category.key === key)?.label ?? key,
      num: number,
    }),
    [locale, t, number, wiki],
  );
}
