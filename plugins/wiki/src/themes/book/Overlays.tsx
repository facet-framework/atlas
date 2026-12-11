/**
 * What opens over the Book's page: the history sheet that pushes the margin aside,
 * and the centred search.
 *
 * @facet: customization/documents/wiki-plugin
 * @facet-role: related
 */

import {
  useEffect,
  useEffectEvent,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { Badge, IconButton, Kbd, SearchField } from "@facet-tools/ui";

import { usePaged } from "../capped";
import { usePageLog, type Commit } from "../history";
import {
  SEARCH_PAGE,
  moveActive,
  pageCountOf,
  rowsOfPage,
  searchWiki,
  type SearchItem,
} from "../search";
import { useWiki, type Page } from "../view";
import { useBook } from "./context";
import { shortDate, relativeTime } from "./model";

/* History ---------------------------------------------------------------------- */

/** Versions the sheet draws at once; older ones are a page further. */
const HISTORY_PAGE = 30;

type HistoryProps = {
  page: Page | null;
  open: boolean;
  onClose: () => void;
};

const NO_COMMITS: Commit[] = [];

/**
 * A full-height sheet from the right with the page's commits, newest first, a
 * page at a time. It stays mounted so opening and closing are one interruptible
 * transition; closed, it is inert and hidden. The history is read from git when
 * the sheet opens; what git cannot say (no repository, a shallow clone) is said.
 */
export function HistorySheet({ page, open, onClose }: HistoryProps) {
  const { t, locale } = useBook();
  const heading = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  useEffect(() => {
    if (open) heading.current?.focus({ preventScroll: true });
  }, [open]);
  const log = usePageLog(page?.path ?? null, open);
  const commits = log.kind === "log" ? log.commits : NO_COMMITS;
  const paged = usePaged(commits, HISTORY_PAGE);
  return (
    <section
      className="book-history"
      data-open={open || undefined}
      inert={!open}
      aria-hidden={!open || undefined}
      aria-labelledby={titleId}
      data-testid="wiki-history"
    >
      <header className="book-history__head">
        <div>
          <p className="book-label">
            {t("ui.wiki-src-themes-book.overlays-history")}
          </p>
          <h2
            id={titleId}
            ref={heading}
            tabIndex={-1}
            className="book-history__title"
          >
            {page?.title}
          </h2>
        </div>
        <IconButton
          icon="close"
          variant="quiet"
          label={t("ui.wiki-src-themes-book.overlays-close")}
          onClick={onClose}
        />
      </header>
      {log.kind === "failed" ? (
        <p className="book-history__note" data-tone="bad">
          {t("ui.wiki-src-themes-book.overlays-history-could-not-read")}{" "}
          {log.message}
        </p>
      ) : log.kind === "unversioned" ? (
        <p className="book-history__note">
          {t(
            "ui.wiki-src-themes-book.overlays-not-versioned-no-git-repository-holds",
          )}
        </p>
      ) : log.kind === "log" && !commits.length ? (
        <p className="book-history__note">
          {t("ui.wiki-src-themes-book.overlays-no-commit-names-page-yet")}
        </p>
      ) : null}
      {commits.length ? (
        <ol
          className="book-versions"
          aria-label={t("ui.wiki-src-themes-book.overlays-versions")}
        >
          {paged.visible.map((entry, offset) => {
            const index = paged.start + offset;
            return (
              <li key={entry.hash}>
                <div className="book-version" data-testid="wiki-history-commit">
                  <span className="book-version__node" aria-hidden="true" />
                  <span className="book-version__message">
                    {entry.subject}
                    {index === 0 ? (
                      <Badge tone="signal">
                        {t("ui.wiki-src-themes-book.overlays-current")}
                      </Badge>
                    ) : null}
                  </span>
                  <span className="book-version__meta">
                    <span className="book-version__hash">
                      {entry.hash.slice(0, 7)}
                    </span>{" "}
                    · {entry.author} ·{" "}
                    <time
                      dateTime={entry.date}
                      title={shortDate(entry.date, locale)}
                    >
                      {relativeTime(entry.date, locale)}
                    </time>
                  </span>
                </div>
              </li>
            );
          })}
        </ol>
      ) : null}
      {log.kind === "log" && log.shallow ? (
        <p className="book-history__note">
          {t(
            "ui.wiki-src-themes-book.overlays-shallow-clone-older-commits-may-missing",
          )}
        </p>
      ) : null}
      {paged.pages > 1 ? (
        <nav
          className="book-history__pager"
          aria-label={t("ui.wiki-src-themes-book.overlays-versions")}
        >
          <IconButton
            icon="back"
            variant="quiet"
            size="small"
            label={t("ui.wiki-src-themes-book.overlays-newer-versions")}
            disabled={paged.page === 0}
            onClick={paged.previous}
          />
          <span className="book-history__range">
            {t("ui.wiki-src-themes-book.overlays-n", {
              from: paged.start + 1,
              to: paged.end,
              n: commits.length,
            })}
          </span>
          <IconButton
            icon="forward"
            variant="quiet"
            size="small"
            label={t("ui.wiki-src-themes-book.overlays-older-versions")}
            disabled={paged.page >= paged.pages - 1}
            onClick={paged.next}
          />
        </nav>
      ) : null}
    </section>
  );
}

/* Search ----------------------------------------------------------------------- */

type SearchProps = {
  initialQuery?: string;
  recent: readonly string[];
  onOpen: (path: string) => void;
  onClose: () => void;
};

/**
 * The centred search: ranked hits grouped by category, ten at a time. Arrows move
 * (and turn the page at its end), Page Up and Page Down turn it, Enter opens, Esc closes.
 */
export function SearchPalette({
  initialQuery = "",
  recent,
  onOpen,
  onClose,
}: SearchProps) {
  const { t, cat } = useBook();
  const wiki = useWiki();
  const [query, setQuery] = useState(initialQuery);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const result = useMemo(
    () => searchWiki(wiki, query, { recent }),
    [wiki, query, recent],
  );
  const total = result.items.length;
  const current = Math.min(active, Math.max(0, total - 1));
  const page = Math.floor(current / SEARCH_PAGE);
  const rows = rowsOfPage(result, page);
  const pages = pageCountOf(result);
  const optionId = (index: number) => `${listId}-${index}`;
  const pathOf = (item: SearchItem | undefined) =>
    item?.kind === "page" ? item.page.path : null;

  useEffect(() => {
    const el = input.current;
    if (!el) return;
    el.focus();
    el.setAttribute("role", "combobox");
    el.setAttribute("aria-controls", listId);
    el.setAttribute("aria-expanded", "true");
    el.setAttribute("aria-autocomplete", "list");
  }, [listId]);
  useEffect(() => {
    const el = input.current;
    if (!el) return;
    if (total) el.setAttribute("aria-activedescendant", optionId(current));
    else el.removeAttribute("aria-activedescendant");
  });
  useEffect(() => {
    document
      .getElementById(optionId(current))
      ?.scrollIntoView({ block: "nearest" });
  });

  // Keys and the press outside are listened for on the box and the window, so
  // the dialog and its scrim stay plain elements.
  const box = useRef<HTMLDivElement>(null);
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      onClose();
      return;
    }
    const next = moveActive(event.key, current, total);
    if (next !== null) {
      event.preventDefault();
      setActive(next);
    } else if (event.key === "Enter") {
      const path = pathOf(result.items[current]);
      if (path) {
        event.preventDefault();
        onOpen(path);
      }
    }
  });
  const onOutside = useEffectEvent(() => onClose());
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const onDown = (event: PointerEvent) => {
      if (!el.contains(event.target as Node)) onOutside();
    };
    el.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onDown);
    return () => {
      el.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onDown);
    };
  }, []);

  const groupLabel = (key: string) =>
    key === "recent"
      ? t("ui.wiki-src-themes-book.overlays-recently-read")
      : cat(key);

  return (
    <div className="book-search">
      <div
        ref={box}
        className="book-search__box"
        role="dialog"
        aria-modal="true"
        aria-label={t("ui.wiki-src-themes-book.overlays-search-wiki")}
        data-testid="wiki-search"
      >
        <SearchField
          ref={input}
          variant="hero"
          label={t("ui.wiki-src-themes-book.overlays-search-wiki")}
          placeholder={t(
            "ui.wiki-src-themes-book.overlays-pages-words-records",
          )}
          value={query}
          onValueChange={(value) => {
            setQuery(value);
            setActive(0);
          }}
        />
        <ul
          id={listId}
          role="listbox"
          className="book-search__hits"
          aria-label={t("ui.wiki-src-themes-book.overlays-search-wiki")}
        >
          {total === 0 ? (
            <li className="book-search__empty" role="presentation">
              {t("ui.wiki-src-themes-book.overlays-no-page-matches")}
            </li>
          ) : null}
          {rows.map((row) => {
            if (row.kind === "group")
              return (
                <li
                  key={`group-${row.key}`}
                  role="presentation"
                  className="book-hit__group"
                >
                  <span>{groupLabel(row.key)}</span>
                  {query.trim() ? (
                    <span className="book-hit__count">{row.count}</span>
                  ) : null}
                </li>
              );
            const { item, index } = row;
            if (item.kind !== "page") return null;
            const hit = item.page;
            return (
              <li
                key={hit.path}
                id={optionId(index)}
                role="option"
                aria-selected={index === current}
                className="book-hit"
                onMouseMove={() => index !== current && setActive(index)}
                onClick={() => onOpen(hit.path)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") onOpen(hit.path);
                }}
              >
                <span className="book-hit__eyebrow">
                  {item.field === "where" ? hit.path : cat(hit.category)}
                </span>
                <span className="book-hit__title">
                  <Highlight text={hit.title} query={query} />
                </span>
                {hit.excerpt ? (
                  <span className="book-hit__text">
                    <Highlight text={hit.excerpt} query={query} />
                  </span>
                ) : null}
              </li>
            );
          })}
        </ul>
        <footer className="book-search__keys" aria-hidden="true">
          <span>
            <Kbd>↑</Kbd>
            <Kbd>↓</Kbd> {t("ui.wiki-src-themes-book.overlays-move")}
          </span>
          {pages > 1 ? (
            <span>
              <Kbd>PgDn</Kbd>{" "}
              {t("ui.wiki-src-themes-book.overlays-n", {
                from: page * SEARCH_PAGE + 1,
                to: Math.min(total, (page + 1) * SEARCH_PAGE),
                n: total,
              })}
            </span>
          ) : null}
          <span>
            <Kbd>↵</Kbd> {t("ui.wiki-src-themes-book.overlays-open")}
          </span>
          <span>
            <Kbd>esc</Kbd> {t("ui.wiki-src-themes-book.overlays-close")}
          </span>
        </footer>
      </div>
    </div>
  );
}

/** `text` with every word of `query` marked. */
function Highlight({ text, query }: { text: string; query: string }) {
  const words = query
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (!words.length) return <>{text}</>;
  const parts = text.split(new RegExp(`(${words.join("|")})`, "gi"));
  return (
    <>
      {parts.map((part, index) =>
        index % 2 === 1 ? <mark key={index}>{part}</mark> : part,
      )}
    </>
  );
}
