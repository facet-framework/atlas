/**
 * The Book's index: a narrow column of fixed width with every category
 * and page title (truncated where long) and the current page's sections as ticks on
 * a reading-progress rail. While the reader reads, the titles step back to a smaller,
 * quieter size; they stay readable and clickable, nothing waits for a hover, and the
 * column keeps its width, so the article never moves.
 *
 * @facet: customization/documents/wiki-plugin
 * @facet-role: related
 */

import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";

import { pagesOf, useWiki, type Page } from "../view";
import { useBook } from "./context";
import { categoryRoute } from "./model";

export type TocEntry = { id: string; label: string; level: 2 | 3 };

type IndexProps = {
  current: Page | null;
  /** The category being read: the current page's, or the list that is open. */
  category: string | null;
  toc: TocEntry[];
  section: string | null;
  condensed: boolean;
  onSection: (id: string) => void;
  /** In the phone's sheet the index never condenses and has no home row. */
  inSheet?: boolean;
};

/** A category up to this size lists every page; a larger one the current page's neighbours. */
const WHOLE_UP_TO = 12;
/** Neighbours on either side of the current page in a large category. */
const AROUND = 3;
/** A wiki up to this size keeps every category open; a larger one only the one being read. */
const OPEN_UP_TO = 24;
/** Letters typed within this many ms extend the type-ahead query. */
const TYPE_AHEAD_MS = 700;

/** The pages to list for a category: all of a small one, a window of a large one. */
function windowOf(pages: Page[], current: string | undefined) {
  if (pages.length <= WHOLE_UP_TO) return pages;
  const at = Math.max(
    0,
    pages.findIndex((page) => page.path === current),
  );
  const start = Math.max(
    0,
    Math.min(at - AROUND, pages.length - (AROUND * 2 + 1)),
  );
  return pages.slice(start, start + AROUND * 2 + 1);
}

/**
 * The index column. Only the category being read is open; the others are folded
 * with their counts and open on a click. A large category lists the current page and
 * its neighbours, then "All n". Letters typed in the index jump to the first title that
 * starts with them. The column keeps its width: titles truncate, nothing pushes the
 * article.
 */
export function BookIndex({
  current,
  category,
  toc,
  section,
  condensed,
  onSection,
  inSheet,
}: IndexProps) {
  const book = useBook();
  const wiki = useWiki();
  const { t } = book;
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set());
  // Type-ahead: letters typed in the index jump to the first title that starts with
  // them; a large category's window moves to that page.
  const [anchor, setAnchor] = useState<Record<string, string>>({});
  const typed = useRef({ query: "", at: 0 });
  const navRef = useRef<HTMLElement>(null);
  const typeAhead = (event: ReactKeyboardEvent<HTMLElement>) => {
    const { key } = event;
    const now = event.timeStamp;
    const going = now - typed.current.at < TYPE_AHEAD_MS;
    if (
      key.length !== 1 ||
      (key === " " && !going) ||
      key === "/" ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey
    )
      return;
    // A space inside a word being typed belongs to the word, not to the button.
    if (key === " ") event.preventDefault();
    const query = going
      ? typed.current.query + key.toLowerCase()
      : key.toLowerCase();
    typed.current = { query, at: now };
    const order = wiki.categories.flatMap((cat) => pagesOf(wiki, cat.key));
    const from = order.findIndex(
      (page) =>
        page.path ===
        (document.activeElement as HTMLElement | null)?.dataset?.path,
    );
    const start = query.length === 1 ? from + 1 : Math.max(from, 0);
    const match = [...order.slice(start), ...order.slice(0, start)].find(
      (page) => page.title.toLowerCase().startsWith(query),
    );
    if (!match) return;
    event.preventDefault();
    if (wiki.pages.length > OPEN_UP_TO)
      setOpened((current) => new Set(current).add(match.category));
    setAnchor((current) => ({ ...current, [match.category]: match.path }));
    setFocusPath(match.path);
  };
  // The match is focused once the index has drawn it (its category may just have opened).
  const [focusPath, setFocusPath] = useState<string | null>(null);
  useEffect(() => {
    if (!focusPath) return;
    navRef.current
      ?.querySelector<HTMLElement>(`[data-path="${CSS.escape(focusPath)}"]`)
      ?.focus();
    setFocusPath(null);
  }, [focusPath]);

  const pageButton = (page: Page) => {
    const isCurrent = page.path === current?.path;
    return (
      <li key={page.path}>
        <button
          type="button"
          className="book-index__page"
          aria-current={isCurrent ? "page" : undefined}
          data-status={page.status}
          data-path={page.path}
          title={page.title}
          onClick={(event) => {
            const label =
              event.currentTarget.querySelector(".book-index__label");
            book.go(page.path, label);
          }}
        >
          <span className="book-index__label">{page.title}</span>
        </button>
        {isCurrent && toc.length ? (
          <ol
            className="book-toc"
            aria-label={t("ui.wiki-src-themes-book.index-contents")}
          >
            {toc.map((entry) => (
              <li key={entry.id} data-level={entry.level}>
                <button
                  type="button"
                  className="book-toc__item"
                  aria-current={entry.id === section ? "location" : undefined}
                  onClick={() => onSection(entry.id)}
                >
                  <span className="book-index__mark" aria-hidden="true">
                    <span className="book-toc__tick" />
                  </span>
                  <span className="book-index__label">{entry.label}</span>
                </button>
              </li>
            ))}
            <li className="book-toc__rail" aria-hidden="true">
              <span className="book-toc__fill" />
            </li>
          </ol>
        ) : null}
      </li>
    );
  };

  return (
    // Letters typed in the index jump to a title; every target is a real button.
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <nav
      ref={navRef}
      onKeyDown={typeAhead}
      className="book-index"
      data-condensed={(condensed && !inSheet) || undefined}
      data-sheet={inSheet || undefined}
      aria-label={t("ui.wiki-src-themes-book.index-pages")}
    >
      {inSheet ? null : (
        <button
          type="button"
          className="book-index__home"
          aria-current={current || category ? undefined : "page"}
          onClick={(event) => book.go(null, event.currentTarget)}
        >
          <span className="book-index__label">
            {t("ui.wiki-src-themes-book.index-wiki")}
          </span>
        </button>
      )}
      {wiki.categories.map((cat) => {
        const pages = pagesOf(wiki, cat.key);
        if (!pages.length) return null;
        const here = category === cat.key;
        const open =
          here || opened.has(cat.key) !== wiki.pages.length <= OPEN_UP_TO;
        const shown = open
          ? windowOf(pages, anchor[cat.key] ?? current?.path)
          : [];
        return (
          <section
            key={cat.key}
            className="book-index__part"
            data-here={here || undefined}
            data-open={open || undefined}
          >
            <h2 className="book-index__cat">
              <button
                type="button"
                className="book-index__fold"
                aria-expanded={open}
                onClick={() =>
                  setOpened((current) => {
                    const next = new Set(current);
                    if (next.has(cat.key)) next.delete(cat.key);
                    else next.add(cat.key);
                    return next;
                  })
                }
              >
                <span className="book-index__label">{cat.label}</span>
                <span className="book-index__count">
                  {book.num(pages.length)}
                </span>
              </button>
            </h2>
            {open ? (
              <ul>
                {shown.map(pageButton)}
                {pages.length > shown.length ? (
                  <li>
                    <button
                      type="button"
                      className="book-index__page book-index__all"
                      onClick={() => book.go(categoryRoute(cat.key))}
                    >
                      <span className="book-index__label">
                        {t("ui.wiki-src-themes-book.index-all-n", {
                          n: pages.length,
                        })}
                      </span>
                    </button>
                  </li>
                ) : null}
              </ul>
            ) : null}
          </section>
        );
      })}
    </nav>
  );
}
