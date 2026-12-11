/**
 * The Panes labels in the active Atlas language, a category's name as the wiki
 * declares it, a page's status, dates and numbers.
 *
 * @facet: customization/documents/wiki-plugin
 * @facet-role: related
 */

import { useMemo } from "react";
import { useText } from "../../../../../frontend/src/plugin/components";
import { useWiki, type Page } from "../view";

const STATUS_KEY = {
  draft: "ui.wiki-src-themes-panes.text-draft",
  maintained: "ui.wiki-src-themes-panes.text-maintained",
  reviewed: "ui.wiki-src-themes-panes.text-reviewed",
  outdated: "ui.wiki-src-themes-panes.text-outdated",
} as const;

export type PanesText = {
  locale: string;
  t: (key: string, params?: Record<string, string | number>) => string;
  /** A category's name, as `wiki.yaml` declares it. */
  category: (key: string) => string;
  /** A page's status as the reader reads it; an unknown one as written. */
  status: (page: Pick<Page, "status" | "rawStatus">) => string;
  date: (iso: string) => string;
  number: (n: number) => string;
};

/** The Panes labels in the active Atlas language. */
export function usePanesText(): PanesText {
  const { locale, t, number } = useText();
  const wiki = useWiki();
  return useMemo(() => {
    const format = new Intl.DateTimeFormat(locale, {
      day: "numeric",
      month: "short",
      year: "numeric",
    });
    const text = (key: string, params?: Record<string, string | number>) =>
      t(key, params);
    return {
      locale,
      t: text,
      category: (key) =>
        wiki.categories.find((category) => category.key === key)?.label ?? key,
      status: (page) =>
        page.status === "unknown"
          ? (page.rawStatus ?? text("ui.wiki-src-themes-panes.text-no-status"))
          : text(STATUS_KEY[page.status]),
      date: (iso) => format.format(new Date(iso)),
      number,
    };
  }, [locale, t, number, wiki]);
}
