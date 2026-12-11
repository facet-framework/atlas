/**
 * Panes: follow a thought without losing it.
 *
 * Every link opens its target as a new pane to the right of the pane it sits in, and
 * closes whatever was open after that pane, so the open panes always form one trail.
 * Older panes fold into spines when the row runs out of width; the newest pane is
 * always whole. On a phone the trail becomes a card stack.
 *
 * Motion is calm: short distances, no lift, no spring, one token per transition type.
 * - a pane enters with a short slide from the right and a fade
 *   (`--t-motion-duration-enter`, `--t-motion-ease-out`);
 * - widths (fold to a spine, unfold, the newest pane taking the free width) move with
 *   the same token; the spine title fades in, it does not turn;
 * - closing panes fade out with a short slide to the right
 *   (`--t-motion-duration-hit`), as ghosts outside the trail;
 * - new content in a pane that stays fades in as one (`--t-motion-duration-enter`);
 * - history replaces the page inside the same pane: the header stays, the body
 *   crossfades to the version list with a few pixels of rise (`--t-motion-duration-enter`);
 * - the contents marker and the link marks answer in `--t-motion-duration-hit`.
 *
 * Editing happens in the pane: its header becomes the edit bar and the editor takes the
 * place of the page's blocks.
 *
 * The trail is the layout's own; the place is the host's. The newest page or list is
 * reported as the place, so the address names what the reader reads. A place the host
 * changes (back, forward, a link from outside) trims the trail to it when it is open,
 * and starts a new trail with it when it is not.
 * Nothing waits for an animation: state changes first, CSS transitions retarget from
 * where they are. With reduced motion nothing travels; the tokens shorten the fades.
 *
 * @facet: customization/documents/wiki-plugin
 * @facet-role: related
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { Breadcrumbs, Button, Icon, IconButton, Kbd } from "@facet-tools/ui";
import { ConfluenceMark } from "../../confluence/badge";
import { CATEGORY_ROUTE, type WikiThemeProps } from "../contract";
import { blankPage, type Page } from "../view";
import {
  CategoryMark,
  HistoryContent,
  CategoryContent,
  IndexContent,
  KIND_LABEL,
  MissingContent,
  PageContent,
  RecordContent,
  StatusBadge,
  TermContent,
  paneTitle,
  type Open,
} from "./Content";
import {
  STACK_BELOW,
  layoutPanes,
  openAfter,
  useWiki,
  wikiPage,
  targetKey,
  type PageFilter,
  type PaneLayout,
  type PaneTarget,
  type TrailItem,
} from "./model";
import {
  SEARCH_PAGE,
  moveActive,
  rowsOfPage,
  searchWiki as searchAll,
} from "../search";
import { usePanesText, type PanesText } from "./text";
import "./panes.css";

/** Trail crumbs shown after "Wiki"; older ones fold into "+n". */
const CRUMBS_SHOWN = 3;

export type PanesProps = WikiThemeProps;

type Nav = { trail: TrailItem[]; past: TrailItem[][]; future: TrailItem[][] };
type Ghost = {
  id: number;
  item: TrailItem;
  left: number;
  width: number;
  stack: boolean;
};

/** The pane a place opens: a page, a page nobody wrote, or a category's list. */
function targetOf(
  place: string | null,
  resolve: (path: string) => Page | undefined,
): TrailItem | null {
  if (!place) return null;
  if (place.startsWith(CATEGORY_ROUTE)) {
    const [id, filter] = place.slice(CATEGORY_ROUTE.length).split(":");
    return {
      kind: "category",
      id: id ?? "",
      filter: (filter as PageFilter | undefined) || undefined,
    };
  }
  const page = resolve(place);
  if (page) return { kind: "page", id: page.path };
  const name = place.replace(/\.md$/, "").split("/").pop() ?? place;
  return { kind: "missing", id: place, label: name };
}

/** The place a pane names; records and terms are no place of the wiki's. */
function placeOf(item: TrailItem): string | null {
  if (item.kind === "page" || item.kind === "missing") return item.id;
  if (item.kind === "category")
    return `${CATEGORY_ROUTE}${item.id}${item.filter ? `:${item.filter}` : ""}`;
  return null;
}

/** Edge of each older card that peeks above the top card on a phone. */
const STACK_EDGE = 20;
const STACK_PEEK = 3;
/** The gap between two sheets in the row (`--t-space-sm`). */
const GAP = 8;

function useReducedMotion(forced?: boolean) {
  const system = useSyncExternalStore(
    (onChange) => {
      const query = window.matchMedia("(prefers-reduced-motion: reduce)");
      query.addEventListener("change", onChange);
      return () => query.removeEventListener("change", onChange);
    },
    () => window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    () => false,
  );
  return forced || system;
}

function isTyping(target: EventTarget | null) {
  return (
    target instanceof HTMLElement &&
    (target.tagName === "INPUT" ||
      target.tagName === "TEXTAREA" ||
      target.isContentEditable)
  );
}

export function Panes({
  reducedMotion,
  place,
  onNavigate,
  resolve,
  tools,
  notes,
  editing,
  onEdit,
  onAsk,
  onOpenRecord,
}: PanesProps) {
  const text = usePanesText();
  const wiki = useWiki();
  const reduced = useReducedMotion(reducedMotion);
  const [nav, setNav] = useState<Nav>(() => {
    const first = targetOf(place, resolve);
    return { trail: first ? [first] : [], past: [], future: [] };
  });
  const { trail } = nav;
  const [focus, setFocus] = useState(trail.length);
  const [histories, setHistories] = useState<Set<string>>(() => new Set());
  const [scrolled, setScrolled] = useState<Set<number>>(() => new Set());
  const [crumbsOpen, setCrumbsOpen] = useState<string | null>(null);
  const [palette, setPalette] = useState<{
    from: number;
    trigger: Element | null;
  } | null>(null);
  const [ghosts, setGhosts] = useState<Ghost[]>([]);
  const [available, setAvailable] = useState(1400);
  const rowRef = useRef<HTMLDivElement>(null);
  const paneRefs = useRef<(HTMLElement | null)[]>([]);
  const pendingFocus = useRef<number | null>(null);
  const ghostId = useRef(0);

  // The row's width decides the layout; the observer reports it before the first paint.
  useLayoutEffect(() => {
    const row = rowRef.current;
    if (!row) return;
    const observer = new ResizeObserver(([entry]) => {
      setAvailable(Math.floor(entry.contentRect.width));
    });
    observer.observe(row);
    return () => observer.disconnect();
  }, []);

  /** The page a pane shows, a page being written included. */
  const pageOf = (item: TrailItem | undefined): Page | undefined => {
    if (!item || (item.kind !== "page" && item.kind !== "missing"))
      return undefined;
    return (
      resolve(item.id) ??
      (editing?.path === item.id ? blankPage(item.id) : undefined)
    );
  };

  // The newest page or list is the host's place; reported when the trail moves
  // away from it, once per move while the host takes it over.
  const newest = [...trail].reverse().map(placeOf).find(Boolean) ?? null;
  const reported = useRef<string | null>(null);
  useEffect(() => {
    if (newest === place) {
      reported.current = place;
      return;
    }
    if (newest === reported.current) return;
    reported.current = newest;
    onNavigate(newest);
  }, [newest, place, onNavigate]);

  // A place the host changed that is not the trail's own (back, a link from
  // outside): trimmed to it when it is open, a new trail when not.
  const [seenPlace, setSeenPlace] = useState(place);
  if (seenPlace !== place) {
    setSeenPlace(place);
    if (place !== newest) {
      const at = trail.findIndex((item) => placeOf(item) === place);
      const first = targetOf(place, resolve);
      const next = at >= 0 ? trail.slice(0, at + 1) : first ? [first] : [];
      setNav((current) => ({
        trail: next,
        past: [...current.past, current.trail],
        future: [],
      }));
      setFocus(next.length);
    }
  }

  const editingIndex = editing
    ? trail.findIndex(
        (item) =>
          (item.kind === "page" || item.kind === "missing") &&
          item.id === editing.path,
      ) + 1
    : 0;

  const stack = available < STACK_BELOW;
  const kinds = useMemo(
    () => ["index" as const, ...trail.map((item) => item.kind)],
    [trail],
  );
  const layout: PaneLayout[] = useMemo(
    () => layoutPanes(kinds, Math.min(focus, kinds.length - 1), available, GAP),
    [kinds, focus, available],
  );

  // Focus and reveal the pane a navigation asked for, once it is in the document.
  useEffect(() => {
    const index = pendingFocus.current;
    if (index === null) return;
    pendingFocus.current = null;
    const pane = paneRefs.current[index];
    if (!pane) return;
    pane.focus({ preventScroll: true });
    if (!stack)
      pane.scrollIntoView({
        inline: "nearest",
        block: "nearest",
        behavior: reduced ? "auto" : "smooth",
      });
  });

  /** Moves to a new trail: panes that close leave as ghosts, the old trail goes to `past`. */
  const go = useCallback(
    (next: TrailItem[], how: "push" | "back" | "forward" = "push") => {
      setNav((current) => {
        if (next === current.trail) return current;
        if (how === "back")
          return {
            trail: next,
            past: current.past.slice(0, -1),
            future: [current.trail, ...current.future],
          };
        if (how === "forward")
          return {
            trail: next,
            past: [...current.past, current.trail],
            future: current.future.slice(1),
          };
        return {
          trail: next,
          past: [...current.past, current.trail],
          future: [],
        };
      });
      // Panes that are no longer in the trail at their position leave to the right.
      const leaving: Ghost[] = [];
      let left = 0;
      layout.forEach((pane, index) => {
        // A slot that still exists keeps its element and only swaps its content.
        const item = trail[index - 1];
        if (item && !next[index - 1])
          leaving.push({
            id: (ghostId.current += 1),
            item,
            left,
            width: pane.width,
            stack,
          });
        left += pane.width + GAP;
      });
      if (leaving.length) setGhosts((current) => [...current, ...leaving]);
      setFocus(next.length);
      pendingFocus.current = next.length;
    },
    [layout, trail, stack],
  );

  const openFrom = useCallback(
    (pane: number): Open =>
      (target, opener) => {
        go(openAfter(trail, pane, { ...target, opener }));
      },
    [go, trail],
  );

  const closeFrom = useCallback(
    (pane: number) => go(trail.slice(0, pane - 1)),
    [go, trail],
  );

  const back = () => {
    const previous = nav.past[nav.past.length - 1];
    if (previous) go(previous, "back");
  };
  const forward = () => {
    const next = nav.future[0];
    if (next) go(next, "forward");
  };

  const toggleHistory = (key: string) =>
    setHistories((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  /** Back from the history to the page; the focus goes to the History toggle it came from. */
  const closeHistory = (index: number, key: string) => {
    toggleHistory(key);
    window.requestAnimationFrame(() =>
      paneRefs.current[index]
        ?.querySelector<HTMLElement>("[data-history-toggle]")
        ?.focus({ preventScroll: true }),
    );
  };

  const focusPane = (index: number) => {
    const clamped = Math.max(0, Math.min(index, trail.length));
    setFocus(clamped);
    pendingFocus.current = clamped;
    // Re-render so the effect runs even when the focus index is unchanged.
    setScrolled((current) => new Set(current));
  };

  // The pane being edited is whole; leaving the editor gives the focus back to its Edit.
  const wasEditing = useRef(editingIndex);
  useEffect(() => {
    const before = wasEditing.current;
    wasEditing.current = editingIndex;
    if (editingIndex > 0 && editingIndex !== before) {
      setFocus(editingIndex);
    } else if (!editingIndex && before > 0) {
      window.requestAnimationFrame(() =>
        paneRefs.current[before]
          ?.querySelector<HTMLElement>("[data-wiki-edit]")
          ?.focus({ preventScroll: true }),
      );
    }
  }, [editingIndex]);

  /*
   * ⌘K and "/" search the wiki from anywhere in it. Atlas has its own ⌘K (the
   * command palette) and / (the chat's commands); the listener runs in the
   * capture phase and marks the event handled, so the host's listeners, which
   * skip a handled event, stay out. While editing, the editor owns the keys.
   */
  const editingNow = !!editing;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (editingNow) return;
      const command =
        (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k";
      const slash =
        event.key === "/" &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !isTyping(event.target);
      if (!command && !slash) return;
      event.preventDefault();
      const pane = (event.target as HTMLElement | null)?.closest?.<HTMLElement>(
        "[data-pane]",
      );
      setPalette({
        from: pane ? Number(pane.dataset.pane) : trail.length,
        trigger: document.activeElement,
      });
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [trail.length, editingNow]);

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (
      palette ||
      editing ||
      isTyping(event.target) ||
      event.altKey ||
      event.metaKey
    )
      return;
    const pane = (event.target as HTMLElement).closest<HTMLElement>(
      "[data-pane]",
    );
    const index = pane ? Number(pane.dataset.pane) : focus;
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      focusPane(index + (event.key === "ArrowLeft" ? -1 : 1));
    } else if (event.key === "Escape") {
      const last = trail[trail.length - 1];
      if (last && histories.has(targetKey(last)))
        closeHistory(trail.length, targetKey(last));
      else if (trail.length) closeFrom(trail.length);
    }
  };

  // A swipe to the right pops the top card on a phone.
  const swipe = useRef<{ x: number; y: number } | null>(null);
  const onPointerDown = (event: ReactPointerEvent) => {
    if (stack) swipe.current = { x: event.clientX, y: event.clientY };
  };
  const onPointerUp = (event: ReactPointerEvent) => {
    const start = swipe.current;
    swipe.current = null;
    if (!start || !trail.length) return;
    const dx = event.clientX - start.x;
    if (dx > 72 && Math.abs(event.clientY - start.y) < 48)
      closeFrom(trail.length);
  };

  /** Search opens over the trail; Esc gives the focus back to what opened it. */
  const openPalette = (from: number, trigger: Element | null) =>
    setPalette({ from, trigger });

  // The rail keeps open the category of the page being read: the newest page or list.
  const currentCategory = useMemo(() => {
    for (const item of [...trail].reverse()) {
      if (item.kind === "category") return item.id;
      if (item.kind === "page") return wikiPage(wiki, item.id)?.category;
    }
    return undefined;
  }, [trail, wiki]);

  const recentRead = useMemo(
    () =>
      [...trail]
        .reverse()
        .flatMap((item) => (item.kind === "page" ? [item.id] : [])),
    [trail],
  );

  const openPaths = useMemo(
    () =>
      new Set(
        trail.filter((item) => item.kind === "page").map((item) => item.id),
      ),
    [trail],
  );

  const trailCrumbs = trail.map((item, i) => ({
    key: `${i}:${targetKey(item)}`,
    label: paneTitle(item, wiki, text),
    onClick: i < trail.length - 1 ? () => go(trail.slice(0, i + 1)) : undefined,
  }));
  // A long trail keeps its last crumbs; the older ones fold into "+n", a list to pick from.
  const folded = Math.max(0, trailCrumbs.length - CRUMBS_SHOWN);
  const crumbs = [
    {
      key: "index",
      label: text.t("ui.wiki-src-themes-panes.panes-wiki"),
      onClick: trail.length ? () => go([]) : undefined,
    },
    ...(folded
      ? [
          {
            key: "folded",
            label: `+${folded}`,
            siblings: trailCrumbs.slice(0, folded).map((crumb) => ({
              key: crumb.key,
              label: crumb.label,
              onSelect: () => {
                setCrumbsOpen(null);
                crumb.onClick?.();
              },
            })),
          },
        ]
      : []),
    ...trailCrumbs.slice(folded),
  ];

  const depthOf = (index: number) => trail.length - index;
  const peek = Math.min(trail.length, STACK_PEEK);

  const renderBody = (item: TrailItem | undefined, index: number) => {
    const ctx = {
      text,
      open: openFrom(index),
      activeLink: trail[index]?.opener,
    };
    if (!item)
      return (
        <>
          {trail.length === 0 ? notes : null}
          <IndexContent
            key={trail.length ? "slim" : "wide"}
            {...ctx}
            wide={trail.length === 0}
            narrow={stack}
            currentCategory={currentCategory}
            openPaths={openPaths}
          />
        </>
      );
    const page = pageOf(item);
    if (page)
      return (
        <PageContent
          page={page}
          editor={editing?.path === page.path ? editing.body : undefined}
          editHead={editing?.path === page.path ? editing : undefined}
          notes={index === trail.length ? notes : undefined}
          {...ctx}
        />
      );
    if (item.kind === "page") return null;
    if (item.kind === "category")
      return (
        <CategoryContent
          id={item.id}
          initialFilter={item.filter}
          openPaths={openPaths}
          {...ctx}
        />
      );
    if (item.kind === "record")
      return (
        <RecordContent id={item.id} onOpenRecord={onOpenRecord} {...ctx} />
      );
    if (item.kind === "term") return <TermContent id={item.id} {...ctx} />;
    return (
      <MissingContent
        path={item.id}
        label={item.label}
        onCreate={() => onEdit(item.id)}
        {...ctx}
      />
    );
  };

  const renderPane = (
    item: TrailItem | undefined,
    index: number,
    ghost?: Ghost,
  ) => {
    const pane = ghost
      ? { width: ghost.width, full: ghost.width, spine: false }
      : layout[index];
    const key = item ? targetKey(item) : "index";
    const page = ghost ? undefined : pageOf(item);
    const editingHere = !!editing && !!page && editing.path === page.path;
    const showsHistory = !!page && !editingHere && histories.has(key);
    const depth = depthOf(index);
    const title =
      page?.title ??
      (item
        ? paneTitle(item, wiki, text)
        : text.t("ui.wiki-src-themes-panes.panes-wiki"));
    const style: Record<string, string | number> = ghost
      ? stack
        ? { "--pn-top": `${peek * STACK_EDGE}px` }
        : {
            insetInlineStart: ghost.left,
            inlineSize: ghost.width,
            "--pn-full": `${ghost.width}px`,
          }
      : stack
        ? {
            "--pn-top": `${Math.max(0, peek - depth) * STACK_EDGE}px`,
            "--pn-depth": Math.min(depth, STACK_PEEK + 1),
          }
        : { inlineSize: pane.width, "--pn-full": `${pane.full}px` };
    const label =
      item?.kind === "page" || !item
        ? title
        : `${text.t(KIND_LABEL[item.kind])}: ${title}`;
    return (
      <section
        key={ghost ? `ghost-${ghost.id}` : `slot-${index}`}
        ref={
          ghost
            ? undefined
            : (node) => {
                paneRefs.current[index] = node;
              }
        }
        className="pn-pane"
        data-pane={ghost ? undefined : index}
        data-kind={item?.kind ?? "index"}
        data-wide={!item && trail.length === 0 ? "" : undefined}
        data-spine={!stack && pane.spine ? "" : undefined}
        data-hidden={!stack && pane.hidden ? "" : undefined}
        data-ghost={ghost ? "" : undefined}
        data-newest={!ghost && index === trail.length ? "" : undefined}
        data-depth={
          stack && !ghost ? Math.min(depth, STACK_PEEK + 1) : undefined
        }
        data-scrolled={scrolled.has(index) ? "" : undefined}
        data-editing={editingHere ? "" : undefined}
        aria-label={label}
        tabIndex={-1}
        inert={ghost ? true : undefined}
        style={style as CSSProperties}
        onAnimationEnd={
          ghost
            ? (event) => {
                if (event.target === event.currentTarget)
                  setGhosts((current) =>
                    current.filter((g) => g.id !== ghost.id),
                  );
              }
            : undefined
        }
      >
        <div
          className="pn-pane__sheet"
          inert={stack && depth > 0 ? true : undefined}
        >
          {/* The home stands alone under the trail bar: no pane header, nothing empty above it. */}
          {editingHere && editing ? (
            <header className="pn-pane__head pn-pane__head--editing">
              {editing.bar}
            </header>
          ) : (
            (item || trail.length > 0) && (
              <header className="pn-pane__head">
                {stack && index > 0 && (
                  <IconButton
                    variant="quiet"
                    icon="back"
                    label={text.t("ui.wiki-src-themes-panes.panes-back")}
                    onClick={() => closeFrom(trail.length)}
                  />
                )}
                <span className="pn-pane__kind">
                  {page && <CategoryMark category={page.category} />}
                  {item?.kind === "category" && (
                    <CategoryMark category={item.id} />
                  )}
                  {item?.kind === "missing" && (
                    <Icon name="warning" size={16} className="pn-pane__warn" />
                  )}
                  <span>
                    {page
                      ? text.category(page.category)
                      : item
                        ? text.t(
                            KIND_LABEL[
                              item.kind as Exclude<PaneTarget["kind"], "page">
                            ],
                          )
                        : `${text.t("ui.wiki-src-themes-panes.panes-wiki")}`}
                  </span>
                </span>
                <span className="pn-pane__title" aria-hidden="true">
                  {item
                    ? title
                    : `${wiki.pages.length} ${text.t("ui.wiki-src-themes-panes.panes-pages-renderpane")}`}
                </span>
                <span className="pn-pane__meta">
                  {page && <StatusBadge page={page} text={text} />}
                  {page?.mirrored && (
                    <span
                      className="pn-sync"
                      title={text.t(
                        "ui.wiki-src-themes-panes.panes-mirrored-confluence",
                      )}
                    >
                      <ConfluenceMark />
                    </span>
                  )}
                </span>
                <span className="pn-pane__actions">
                  {page && (
                    <>
                      <Action
                        icon="history"
                        label={text.t("ui.wiki-src-themes-panes.panes-history")}
                        pressed={showsHistory}
                        data-history-toggle=""
                        onClick={() => toggleHistory(key)}
                      />
                      <Action
                        icon="edit"
                        label={text.t("ui.wiki-src-themes-panes.panes-edit")}
                        data-wiki-edit=""
                        onClick={() => onEdit(page.path)}
                      />
                    </>
                  )}
                  {page && !editing && (
                    <Action
                      icon="chat"
                      label={text.t("ui.wiki-src-themes-panes.panes-ask")}
                      data-wiki="ask"
                      onClick={() => onAsk(page.path)}
                    />
                  )}
                  {item && !stack && (
                    <IconButton
                      variant="quiet"
                      icon="close"
                      label={text.t(
                        "ui.wiki-src-themes-panes.panes-close-pane",
                      )}
                      onClick={() => closeFrom(index)}
                    />
                  )}
                </span>
              </header>
            )
          )}
          <div
            className="pn-body"
            data-view={showsHistory ? "history" : "page"}
          >
            <div
              className="pn-view pn-view--page"
              data-scroll=""
              inert={showsHistory ? true : undefined}
              onScroll={(event) => {
                const past = event.currentTarget.scrollTop > 140;
                if (past !== scrolled.has(index))
                  setScrolled((current) => {
                    const next = new Set(current);
                    if (past) next.add(index);
                    else next.delete(index);
                    return next;
                  });
              }}
            >
              <div className="pn-content" key={key}>
                {renderBody(item, index)}
              </div>
            </div>
            {page && (
              <div
                className="pn-view pn-view--history"
                inert={showsHistory ? undefined : true}
              >
                <div className="pn-content">
                  <HistoryContent
                    page={page}
                    text={text}
                    onBack={() => closeHistory(index, key)}
                  />
                </div>
              </div>
            )}
          </div>
        </div>
        {!stack && !ghost && (
          <button
            type="button"
            className="pn-spine"
            tabIndex={pane.spine ? 0 : -1}
            aria-hidden={pane.spine ? undefined : true}
            aria-label={
              pane.stands
                ? text.t("ui.wiki-src-themes-panes.panes-n-earlier-pages", {
                    n: pane.stands,
                  })
                : `${text.t("ui.wiki-src-themes-panes.panes-expand")}: ${title}`
            }
            onClick={() => focusPane(index + (pane.stands ?? 1) - 1)}
          >
            {pane.stands ? (
              <span className="pn-spine__more">+{pane.stands}</span>
            ) : page ? (
              <CategoryMark category={page.category} />
            ) : (
              <Icon name={item ? "document" : "book"} size={16} />
            )}
            <span className="pn-spine__title">
              {pane.stands
                ? text.t("ui.wiki-src-themes-panes.panes-n-earlier-pages", {
                    n: pane.stands,
                  })
                : title}
            </span>
          </button>
        )}
        {stack && !ghost && depth > 0 && depth <= STACK_PEEK && (
          <button
            type="button"
            className="pn-edge"
            aria-label={`${text.t("ui.wiki-src-themes-panes.panes-back")}: ${title}`}
            onClick={() => go(trail.slice(0, index))}
          >
            <span className="pn-edge__title">{title}</span>
          </button>
        )}
      </section>
    );
  };

  return (
    <>
      {/* The keys move between panes inside the trail; every target is a real control. */}
      {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions */}
      <div
        className="pn-root"
        data-motion={reduced ? "reduced" : "full"}
        data-mode={stack ? "stack" : "row"}
        onKeyDown={onKeyDown}
      >
        <div className="pn-bar">
          <span className="pn-bar__history">
            <IconButton
              variant="quiet"
              size="small"
              icon="back"
              label={text.t("ui.wiki-src-themes-panes.panes-back")}
              disabled={!nav.past.length}
              onClick={back}
            />
            <IconButton
              variant="quiet"
              size="small"
              icon="forward"
              label={text.t("ui.wiki-src-themes-panes.panes-forward")}
              disabled={!nav.future.length}
              onClick={forward}
            />
          </span>
          <Breadcrumbs
            className="pn-bar__crumbs"
            aria-label={text.t("ui.wiki-src-themes-panes.panes-trail")}
            crumbs={crumbs}
            openKey={crumbsOpen}
            onToggleSiblings={(key) =>
              setCrumbsOpen((current) => (current === key ? null : key))
            }
            onClose={() => setCrumbsOpen(null)}
          />
          <IconButton
            variant="quiet"
            icon="search"
            className="pn-bar__search"
            label={text.t("ui.wiki-src-themes-panes.panes-search-wiki")}
            title={text.t("ui.wiki-src-themes-panes.panes-search-wiki-k")}
            aria-keyshortcuts="Meta+K Control+K /"
            aria-haspopup="dialog"
            onClick={(event) => openPalette(focus, event.currentTarget)}
          />
          {tools}
        </div>
        {/* Pointer handlers only read a swipe; every control inside stays a real button. */}
        <div
          className="pn-track"
          ref={rowRef}
          onPointerDown={onPointerDown}
          onPointerUp={onPointerUp}
          style={stack ? ({ "--pn-peek": peek } as CSSProperties) : undefined}
        >
          {renderPane(undefined, 0)}
          {trail.map((item, i) => renderPane(item, i + 1))}
          {ghosts
            .filter((ghost) => ghost.stack === stack)
            .map((ghost) => renderPane(ghost.item, -1, ghost))}
        </div>
        {palette && (
          <Palette
            text={text}
            recent={recentRead}
            onClose={() => {
              setPalette(null);
              restoreFocus(palette.trigger);
            }}
            onPick={(target) => {
              setPalette(null);
              go(openAfter(trail, palette.from, target));
            }}
          />
        )}
      </div>
    </>
  );
}

/* Search ---------------------------------------------------------------------------- */

function Palette({
  text,
  recent,
  onClose,
  onPick,
}: {
  text: PanesText;
  recent: readonly string[];
  onClose: () => void;
  onPick: (target: TrailItem) => void;
}) {
  const wiki = useWiki();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const result = useMemo(
    () => searchAll(wiki, query, { recent, records: true }),
    [wiki, query, recent],
  );
  const total = result.items.length;
  const current = Math.min(active, Math.max(total - 1, 0));
  const page = Math.floor(current / SEARCH_PAGE);
  const rows = rowsOfPage(result, page);

  useEffect(() => {
    ref.current?.querySelector("input")?.focus();
  }, []);

  const pick = (index: number) => {
    const hit = result.items[index];
    if (!hit) return;
    onPick(
      hit.kind === "page"
        ? { kind: "page", id: hit.page.path, opener: "search" }
        : { kind: "record", id: hit.record.id, opener: "search" },
    );
  };

  return (
    <div className="pn-palette">
      <button
        type="button"
        className="pn-palette__scrim"
        aria-label={text.t("ui.wiki-src-themes-panes.panes-close")}
        tabIndex={-1}
        onClick={onClose}
      />
      {/* The dialog takes the list keys while its search field has the focus. */}
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions */}
      <div
        ref={ref}
        className="pn-palette__box"
        role="dialog"
        aria-label={text.t("ui.wiki-src-themes-panes.panes-search-wiki")}
        data-testid="wiki-search"
        onKeyDown={(event) => {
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
            event.preventDefault();
            pick(current);
          }
        }}
      >
        {/* One large field heads the dialog; its rule under the text is its only focus
            mark, so the design system's field ring would draw a second one. */}
        <label className="pn-palette__field">
          <Icon name="search" size={20} />
          <input
            type="search"
            className="pn-palette__input"
            aria-label={text.t("ui.wiki-src-themes-panes.panes-search-wiki")}
            placeholder={text.t("ui.wiki-src-themes-panes.panes-search-wiki")}
            autoComplete="off"
            spellCheck={false}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(0);
            }}
          />
        </label>
        <ul
          className="pn-palette__hits"
          aria-label={text.t("ui.wiki-src-themes-panes.panes-pages")}
        >
          {total === 0 && (
            <li className="pn-palette__empty">
              {text.t("ui.wiki-src-themes-panes.panes-no-pages-found")}
            </li>
          )}
          {rows.map((row) => {
            if (row.kind === "group")
              return (
                <li key={`group-${row.key}`} className="pn-palette__group">
                  <span>
                    {row.key === "recent"
                      ? text.t("ui.wiki-src-themes-panes.panes-recent")
                      : row.key === "records"
                        ? text.t("ui.wiki-src-themes-panes.panes-records")
                        : text.category(row.key)}
                  </span>
                  {query.trim() ? (
                    <span className="pn-palette__count">{row.count}</span>
                  ) : null}
                </li>
              );
            const { item: hit, index } = row;
            return (
              <li key={hit.kind === "page" ? hit.page.path : hit.record.id}>
                <button
                  type="button"
                  className="pn-hit"
                  data-active={index === current ? "" : undefined}
                  onPointerEnter={() => setActive(index)}
                  onClick={() => pick(index)}
                >
                  {hit.kind === "page" ? (
                    <>
                      <CategoryMark category={hit.page.category} />
                      <span className="pn-hit__title">{hit.page.title}</span>
                      <span className="pn-hit__meta">
                        {hit.field === "where"
                          ? hit.page.path
                          : text.category(hit.page.category)}
                      </span>
                      {hit.page.excerpt ? (
                        <span className="pn-hit__excerpt">
                          {hit.page.excerpt}
                        </span>
                      ) : null}
                    </>
                  ) : (
                    <>
                      <Icon name="document" size={16} />
                      <span className="pn-hit__title pn-hit__title--mono">
                        {hit.record.id}
                      </span>
                      <span className="pn-hit__meta">
                        {text.t("ui.wiki-src-themes-panes.panes-record")}
                      </span>
                      <span className="pn-hit__excerpt">
                        {hit.record.summary}
                      </span>
                    </>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
        <p className="pn-palette__keys" aria-hidden="true">
          <Kbd>↑</Kbd>
          <Kbd>↓</Kbd>
          <Kbd>↵</Kbd> {text.t("ui.wiki-src-themes-panes.panes-open")}
          {total > SEARCH_PAGE ? (
            <>
              <Kbd>PgDn</Kbd>{" "}
              {text.t("ui.wiki-src-themes-panes.panes-n", {
                from: page * SEARCH_PAGE + 1,
                to: Math.min(total, (page + 1) * SEARCH_PAGE),
                n: total,
              })}
            </>
          ) : null}
          <Kbd>esc</Kbd> {text.t("ui.wiki-src-themes-panes.panes-close")}
        </p>
      </div>
    </div>
  );
}

/** Gives the focus back to a trigger once an overlay has closed. */
function restoreFocus(trigger: Element | null) {
  window.requestAnimationFrame(() => {
    if (trigger instanceof HTMLElement && trigger.isConnected)
      trigger.focus({ preventScroll: true });
  });
}

/** A pane action with its label; narrow panes show the icon alone (the label stays its name). */
function Action({
  icon,
  label,
  pressed,
  onClick,
  ...data
}: {
  icon: "history" | "edit" | "chat";
  label: string;
  pressed?: boolean;
  onClick: (event: ReactMouseEvent<HTMLButtonElement>) => void;
  "data-history-toggle"?: string;
  "data-wiki-edit"?: string;
  "data-wiki"?: string;
}) {
  return (
    <Button
      variant="quiet"
      size="small"
      icon={icon}
      className="pn-action"
      pressed={pressed}
      aria-pressed={pressed}
      onClick={onClick}
      {...data}
    >
      <span className="pn-action__label">{label}</span>
    </Button>
  );
}
