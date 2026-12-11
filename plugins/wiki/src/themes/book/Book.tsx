/**
 * Book: the wiki as a reading room with living margins.
 *
 * A wiki page is set like a well-made book: a very large title, a calm column of
 * 20 px text, and a wide margin whose notes (records, terms, linked pages, dead
 * links) stand beside the sentence that mentions them. The index on the left
 * condenses into a spine with a reading-progress rail while the reader reads.
 *
 * The place is the host's: a link asks `onNavigate`, and the page follows the
 * place that comes back. What only the Book has (the open history, the search,
 * the pinned note) is its own and is let go when the place changes.
 *
 * @facet: customization/documents/wiki-plugin
 * @facet-role: related
 */

import "./book.css";

import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Button, IconButton, Sheet } from "@facet-tools/ui";

import type { WikiThemeProps } from "../contract";
import { blankPage, tocOfPage } from "../view";
import { BookContext, type BookActions } from "./context";
import { BookIndex } from "./Index";
import { CategorySpread, MissingSpread, PageSpread, StartSpread } from "./Leaf";
import { parseCategoryRoute } from "./model";
import { leaveGhost, prefersReducedMotion, setBody, setTitle } from "./motion";
import { HistorySheet, SearchPalette } from "./Overlays";
import { useBookText } from "./text";

export type BookLayout = "wide" | "medium" | "narrow";

export type BookProps = WikiThemeProps;

const STATUS_KEY = {
  draft: "ui.wiki-src-themes-book.book-draft",
  maintained: "ui.wiki-src-themes-book.book-maintained",
  reviewed: "ui.wiki-src-themes-book.book-reviewed",
  outdated: "ui.wiki-src-themes-book.book-outdated",
} as const;

type Marked = { id: string; el: HTMLElement | null } | null;

/** Container widths at which the layout changes, in px. */
const WIDE_FROM = 1180;
const MEDIUM_FROM = 840;

function isEditable(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return (
    !!el &&
    (el.isContentEditable ||
      ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName))
  );
}

function chromeOf(el: Element): number {
  return (
    parseFloat(
      getComputedStyle(el).getPropertyValue("--t-layout-chrome-height"),
    ) || 0
  );
}

export function Book({
  place,
  onNavigate,
  recent,
  resolve,
  tools,
  notes,
  editing,
  onEdit,
  onAsk,
  onOpenRecord,
  reducedMotion,
}: BookProps) {
  const text = useBookText();
  const { t, locale } = text;
  const path = place;
  // A category's page list has a place of its own beside page paths.
  const route = parseCategoryRoute(path);
  const page =
    path && !route
      ? (resolve(path) ?? (editing?.path === path ? blankPage(path) : null))
      : null;
  const missing = !!path && !route && !page;
  const editingHere = !!editing && !!page && editing.path === page.path;
  // The page read before this one, so "Read next" does not send the reader back.
  const from = recent.find((entry) => entry !== path);

  const [historyOpen, setHistoryOpen] = useState(false);
  const [search, setSearch] = useState<string | null>(null);
  const [indexOpen, setIndexOpen] = useState(false);
  const [hovered, setHovered] = useState<Marked>(null);
  const [pinned, setPinned] = useState<Marked>(null);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [condensed, setCondensed] = useState(false);
  const [section, setSection] = useState<string | null>(null);
  const [layout, setLayout] = useState<BookLayout>("wide");
  const [systemReduced] = useState(prefersReducedMotion);
  const reduced = !!reducedMotion || systemReduced;
  const narrow = layout === "narrow";

  // A new place lets go of what belonged to the old one.
  const [shownPlace, setShownPlace] = useState(place);
  if (shownPlace !== place) {
    setShownPlace(place);
    setPinned(null);
    setHovered(null);
    setIndexOpen(false);
    setSearch(null);
  }

  const root = useRef<HTMLDivElement>(null);
  const spread = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const ghosts = useRef<HTMLDivElement>(null);
  const flyFrom = useRef<DOMRect | null>(null);
  const settled = useRef(false);

  /* Layout follows the width the Book is given, not the window. */
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const measure = () => {
      const width = el.getBoundingClientRect().width;
      setLayout(
        width >= WIDE_FROM
          ? "wide"
          : width >= MEDIUM_FROM
            ? "medium"
            : "narrow",
      );
    };
    measure();
    const resize = new ResizeObserver(measure);
    resize.observe(el);
    return () => resize.disconnect();
  }, []);

  /* Search, sheets and history give the focus back to what opened them. A shortcut
     opened from nowhere gives it to the control that does the same. */
  const opener = useRef<HTMLElement | null>(null);
  const remember = () => {
    const el = document.activeElement;
    opener.current =
      el instanceof HTMLElement && el !== document.body ? el : null;
  };
  const restore = (fallback: string) => {
    const el = opener.current;
    opener.current = null;
    requestAnimationFrame(() => {
      const target =
        el && el.isConnected && !el.closest("[inert]")
          ? el
          : root.current?.querySelector<HTMLElement>(fallback);
      target?.focus({ preventScroll: true });
    });
  };
  const openSearch = () => {
    remember();
    setSearch("");
  };
  const closeSearch = () => {
    setSearch(null);
    restore('[data-book="search"]');
  };
  const toggleHistory = () => {
    if (historyOpen) closeHistory();
    else {
      remember();
      setHistoryOpen(true);
    }
  };
  const closeHistory = () => {
    setHistoryOpen(false);
    restore('[data-book="history"]');
  };

  /**
   * Leaves the current place for `target` through the host; the old page fades
   * out on its own and, from the index, the pressed title flies to the new one.
   */
  const go = (target: string | null, origin?: Element | null) => {
    if (target === path) {
      window.scrollTo({ top: 0, behavior: reduced ? "auto" : "smooth" });
      setIndexOpen(false);
      setSearch(null);
      return;
    }
    if (spread.current && ghosts.current)
      leaveGhost(ghosts.current, spread.current, reduced);
    const index = root.current?.querySelector(".book-index");
    flyFrom.current =
      origin && index?.contains(origin) ? origin.getBoundingClientRect() : null;
    onNavigate(target);
  };

  /* Leaving the editor gives the focus back to Edit. */
  const wasEditing = useRef(false);
  useEffect(() => {
    if (wasEditing.current && !editing)
      requestAnimationFrame(() =>
        root.current
          ?.querySelector<HTMLElement>('[data-book="edit"]')
          ?.focus({ preventScroll: true }),
      );
    wasEditing.current = !!editing;
  }, [editing]);

  /* A new place starts at its top; its title sets in and its body rises. Every
     change of place counts, the host's own too (back, a link from outside); the
     first place the Book opens on stays where the reader is. */
  useLayoutEffect(() => {
    if (!settled.current) {
      settled.current = true;
      return;
    }
    window.scrollTo({ top: 0 });
    if (title.current) setTitle(title.current, flyFrom.current, reduced);
    if (body.current) setBody(body.current, reduced);
    flyFrom.current = null;
  }, [place, reduced]);

  /* Reading position: the index condenses, the rail fills, the section is marked. */
  useEffect(() => {
    let frame = 0;
    const read = () => {
      frame = 0;
      const el = root.current;
      const head = title.current;
      const text = body.current;
      if (!el || !head || !text) return;
      const top = chromeOf(el);
      setCondensed(head.getBoundingClientRect().bottom < top + 56);
      const box = text.getBoundingClientRect();
      const span = Math.max(1, box.height - window.innerHeight * 0.5);
      const progress = Math.min(1, Math.max(0, (top + 80 - box.top) / span));
      el.style.setProperty("--book-progress", progress.toFixed(4));
      let here: string | null = null;
      text
        .querySelectorAll<HTMLElement>(".book-h2, .book-h3")
        .forEach((heading) => {
          if (heading.getBoundingClientRect().top < top + 160)
            here = heading.id.replace(/^book-/, "");
        });
      setSection(here);
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(read);
    };
    read();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, [path, layout]);

  /*
   * ⌘K or / searches the wiki, Esc lets go of the innermost thing. Atlas has its
   * own ⌘K (the command palette) and / (the chat's commands); in the wiki the
   * wiki's search answers. The listener runs in the capture phase and marks the
   * event handled, so the host's listeners, which skip a handled event, stay out.
   */
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    // While editing, the editor owns the keys (⌘K links, / opens its commands).
    if (editing) return;
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
      event.preventDefault();
      if (search === null) openSearch();
      else closeSearch();
    } else if (
      event.key === "/" &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.altKey &&
      !isEditable(event.target) &&
      search === null
    ) {
      event.preventDefault();
      openSearch();
    } else if (event.key === "Escape" && search === null && !editing) {
      if (pinned) setPinned(null);
      else if (historyOpen) closeHistory();
    }
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent) => onKey(event);
    window.addEventListener("keydown", listener, true);
    return () => window.removeEventListener("keydown", listener, true);
  }, []);

  /* A click anywhere but on a mention or a note lets go of the pinned note. */
  useEffect(() => {
    if (!pinned) return;
    const onDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest(".book-mention, .book-note")) return;
      setPinned(null);
    };
    window.addEventListener("pointerdown", onDown);
    return () => window.removeEventListener("pointerdown", onDown);
  }, [pinned]);

  const actions: BookActions = {
    ...text,
    go,
    activeNote: hovered?.id ?? pinned?.id ?? null,
    hover: (id, el) => setHovered(id ? { id, el: el ?? null } : null),
    pin: (id, el) =>
      setPinned((current) =>
        current?.id === id ? null : { id, el: el ?? null },
      ),
    expanded,
    toggle: (id) =>
      setExpanded((current) => {
        const next = new Set(current);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      }),
    edit: (target) => {
      const next = target ?? path;
      if (!next) return;
      if (next !== path) go(next);
      onEdit(next);
    },
    openRecord: onOpenRecord,
    status: (of) =>
      of.status === "unknown"
        ? (of.rawStatus ?? t("ui.wiki-src-themes-book.book-no-status"))
        : t(STATUS_KEY[of.status]),
    narrow,
    reduced,
  };

  const toc = page ? tocOfPage(page) : [];
  const jump = (id: string) => {
    const heading = document.getElementById(`book-${id}`);
    if (heading && root.current) {
      // Below the shell's bars and the Book's own bar, with air above the heading.
      const top =
        heading.getBoundingClientRect().top +
        window.scrollY -
        chromeOf(root.current) -
        96;
      window.scrollTo({ top, behavior: reduced ? "auto" : "smooth" });
    }
    setIndexOpen(false);
  };

  const pageActions = page ? (
    <>
      <Button
        variant="quiet"
        size={narrow ? "small" : "default"}
        icon="spark"
        data-book="ask"
        data-wiki="ask"
        disabled={!!editing}
        onClick={() => onAsk()}
      >
        {t("ui.wiki-src-themes-book.book-ask")}
      </Button>
      <Button
        variant="quiet"
        size={narrow ? "small" : "default"}
        icon="history"
        pressed={historyOpen}
        data-book="history"
        onClick={toggleHistory}
      >
        {t("ui.wiki-src-themes-book.book-history")}
      </Button>
      <Button
        size={narrow ? "small" : "default"}
        icon="edit"
        data-book="edit"
        data-wiki-edit=""
        onClick={() => onEdit(page.path)}
      >
        {t("ui.wiki-src-themes-book.book-edit")}
      </Button>
    </>
  ) : null;

  const index = (
    <BookIndex
      current={page}
      category={route?.key ?? page?.category ?? null}
      toc={toc}
      section={section}
      condensed={condensed || layout === "medium"}
      onSection={jump}
      inSheet={narrow}
    />
  );

  return (
    <BookContext.Provider value={actions}>
      <div
        ref={root}
        className="book"
        data-layout={layout}
        data-motion={reduced ? "reduced" : undefined}
        data-history={historyOpen || undefined}
        data-condensed={condensed || undefined}
        data-editing={editingHere || undefined}
        lang={locale}
      >
        {narrow ? null : <div className="book-index-col">{index}</div>}
        <div className="book-main">
          <div
            className="book-bar"
            data-condensed={condensed || undefined}
            data-editing={editingHere || undefined}
          >
            {editingHere && editing ? (
              editing.bar
            ) : (
              <>
                <div className="book-bar__nav">
                  {narrow ? (
                    <IconButton
                      icon="contents"
                      variant="quiet"
                      label={t("ui.wiki-src-themes-book.book-pages")}
                      onClick={() => setIndexOpen(true)}
                    />
                  ) : null}
                  <IconButton
                    icon="back"
                    variant="quiet"
                    label={t("ui.wiki-src-themes-book.book-back")}
                    disabled={!recent.length}
                    onClick={() => window.history.back()}
                  />
                </div>
                <div className="book-bar__head">
                  {
                    <button
                      type="button"
                      className="book-bar__running"
                      data-show={condensed || undefined}
                      tabIndex={condensed ? 0 : -1}
                      aria-hidden={!condensed || undefined}
                      onClick={() =>
                        window.scrollTo({
                          top: 0,
                          behavior: reduced ? "auto" : "smooth",
                        })
                      }
                    >
                      {page ? (
                        <span className="book-bar__cat">
                          {text.cat(page.category)}
                        </span>
                      ) : null}
                      <span className="book-bar__title">
                        {page
                          ? page.title
                          : route
                            ? route.key === "*"
                              ? t("ui.wiki-src-themes-book.book-all-pages")
                              : text.cat(route.key)
                            : t("ui.wiki-src-themes-book.book-wiki")}
                      </span>
                    </button>
                  }
                </div>
                <div className="book-bar__actions">
                  <IconButton
                    icon="search"
                    variant="quiet"
                    label={t("ui.wiki-src-themes-book.book-search-wiki")}
                    title={`${t("ui.wiki-src-themes-book.book-search-wiki")} · ⌘K`}
                    aria-keyshortcuts="Meta+K /"
                    data-book="search"
                    onClick={openSearch}
                  />
                  {tools}
                  {narrow ? null : pageActions}
                </div>
              </>
            )}
          </div>
          {page ? (
            <PageSpread
              key={page.path}
              ref={spread}
              page={page}
              from={from}
              notes={notes}
              thread={{
                active: hovered?.id ?? pinned?.id ?? null,
                from: hovered?.el ?? pinned?.el ?? null,
              }}
              titleRef={title}
              bodyRef={body}
              actions={narrow && !editingHere ? pageActions : undefined}
              editor={editingHere ? editing?.body : undefined}
              editHead={editingHere && editing ? editing : undefined}
            />
          ) : missing && path ? (
            <MissingSpread
              key={path}
              ref={spread}
              titleRef={title}
              bodyRef={body}
              path={path}
              notes={notes}
            />
          ) : route ? (
            <CategorySpread
              key={path}
              ref={spread}
              titleRef={title}
              bodyRef={body}
              category={route.key}
              filter={route.filter}
            />
          ) : (
            <StartSpread
              key="start"
              ref={spread}
              titleRef={title}
              bodyRef={body}
              notes={notes}
            />
          )}
        </div>
        <div ref={ghosts} className="book-ghosts" aria-hidden="true" />
        <HistorySheet
          page={page}
          open={historyOpen && !!page}
          onClose={closeHistory}
        />
        {search !== null ? (
          <SearchPalette
            initialQuery={search}
            recent={recent}
            onOpen={(target) => {
              go(target);
              restore('[data-book="search"]');
            }}
            onClose={closeSearch}
          />
        ) : null}
        {narrow ? (
          <Sheet
            open={indexOpen}
            side="bottom"
            title={t("ui.wiki-src-themes-book.book-pages")}
            onOpenChange={setIndexOpen}
          >
            {index}
          </Sheet>
        ) : null}
      </div>
    </BookContext.Provider>
  );
}
