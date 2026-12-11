import {
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { Badge, Button, EmptyState, Icon, IconButton, SearchField } from "@facet-tools/ui";

import { useText } from "../text";
import { RecordMediaContent } from "../records/RecordMedia";
import { MediaKindGlyph, MediaThumb } from "../records/RecordMediaLayouts";
import { KindFrame } from "./frame";
import { useGroupLabel } from "./Hub";
import type {
  MediaEntry,
  MediaTreeCapability,
  MediaTreeDomain,
  MediaTreeRecord,
  ViewDef,
} from "./model";

export type MediaView = "gallery" | "tree";

/** A recording's name: the scenario's label or id, else the record's label or id. */
export function mediaName(e: MediaEntry): string {
  return e.scenarioId !== null ? (e.scenarioLabel ?? e.scenarioId) : (e.recordLabel ?? e.recordId);
}

/** A recording's address: the record id, with the scenario after `#`. */
export function mediaAddress(e: MediaEntry): string {
  return e.scenarioId !== null ? `${e.recordId}#${e.scenarioId}` : e.recordId;
}

export type MediaPageProps = {
  view: MediaView;
  /** Every recording in the registry, before the search. */
  total: number;
  /** The recordings the search leaves, in registry order. */
  items: MediaEntry[];
  /** The same recordings as a tree. */
  tree: MediaTreeDomain[];
  query: string;
  /** Open tree nodes: domain, `domain/capability` and record ids. */
  expanded: string[];
  /** The recording shown beside the tree, by key. */
  selected: string | null;
  /** The recording the scroll view starts at; `undefined` while it is closed. */
  scrolling?: string;
  mobile?: boolean;
  onView?: (view: MediaView) => void;
  onQuery?: (query: string) => void;
  onToggle?: (id: string) => void;
  onSelect?: (key: string) => void;
  /** Open one recording full size, with its record's others beside it. */
  onOpen?: (key: string) => void;
  /** Open the scroll view at a recording; `null` closes it. */
  onScroll?: (key: string | null) => void;
  onOpenRecord?: (id: string, scenario?: string) => void;
};

const VIEWS: (ViewDef<MediaView> & { label: string })[] = [
  { value: "gallery", label: "ui.screens-contents.media-gallery", icon: "grid" },
  { value: "tree", label: "ui.screens-contents.media-tree", icon: "tree" },
];

// @facet: registry/catalogue/media-browser
// @facet-role: primary
/** Media: every image and video the records and their scenarios declare, as a
 * gallery or a tree, searchable by id and label, and a full-screen view to
 * scroll through them one per screen. */
export function MediaPage(p: MediaPageProps) {
  const { t, plural, number } = useText();
  const group = useGroupLabel();
  const videos = p.items.filter((e) => e.media.kind === "video").length;
  const records = new Set(p.items.map((e) => e.recordId)).size;
  const shown = p.items.find((e) => e.key === p.selected) ?? p.items[0] ?? null;
  const toolbar = p.total ? (
    <>
      <div className="t-c-media__search">
        <SearchField
          label={t("ui.screens-contents.media-search-media")}
          value={p.query}
          placeholder={t("ui.screens-contents.media-id-label")}
          onValueChange={p.onQuery}
        />
      </div>
      {p.items.length ? (
        <Button icon="expand" onClick={() => p.onScroll?.(p.items[0].key)}>
          {t("ui.screens-contents.media-full-screen")}
        </Button>
      ) : null}
    </>
  ) : undefined;
  return (
    <KindFrame
      groupId="Context"
      testId="media-page"
      kindLabel={t("ui.screens-contents.media-media")}
      group={group("Context")}
      figure={number(p.items.length)}
      of={p.items.length !== p.total ? number(p.total) : undefined}
      sentence={plural("ui.screens-contents.media-media-count-records", records)}
      lead={`${plural("ui.screens-contents.media-count-videos", videos)} · ${plural(
        "ui.screens-contents.media-count-images",
        p.items.length - videos,
      )}`}
      views={p.total ? VIEWS.map((v) => ({ ...v, label: t(v.label) })) : undefined}
      view={p.total ? p.view : undefined}
      onView={p.onView}
      toolbar={toolbar}
      aside={
        p.view === "tree" && !p.mobile && shown ? (
          <MediaPreview entry={shown} onOpen={p.onOpen} onOpenRecord={p.onOpenRecord} />
        ) : undefined
      }
    >
      {!p.total ? (
        <EmptyState icon="play" title={t("ui.screens-contents.media-no-record-declares-media")} />
      ) : !p.items.length ? (
        <EmptyState
          icon="search"
          title={t("ui.screens-contents.media-no-media-match-query", { query: p.query })}
          action={
            <Button onClick={() => p.onQuery?.("")}>
              {t("ui.screens-contents.media-clear-search")}
            </Button>
          }
        />
      ) : p.view === "gallery" ? (
        <MediaGallery items={p.items} onOpen={p.onOpen} onOpenRecord={p.onOpenRecord} />
      ) : (
        <MediaTree
          tree={p.tree}
          expanded={p.expanded}
          selected={shown?.key ?? null}
          onToggle={p.onToggle}
          onSelect={p.onSelect}
        />
      )}
      {p.scrolling !== undefined && p.items.length ? (
        <MediaScrollView
          items={p.items}
          start={p.scrolling}
          onClose={() => p.onScroll?.(null)}
          onOpenRecord={p.onOpenRecord}
        />
      ) : null}
    </KindFrame>
  );
}

function KindLabel({ entry }: { entry: MediaEntry }) {
  const { t } = useText();
  return (
    <Badge plain tone="signal">
      <MediaKindGlyph kind={entry.media.kind} />
      {entry.media.kind === "video"
        ? t("ui.screens-contents.media-video")
        : t("ui.screens-contents.media-image")}
    </Badge>
  );
}

/** The address of a recording as the way to its record. */
function AddressRef({
  entry,
  onOpenRecord,
}: {
  entry: MediaEntry;
  onOpenRecord?: (id: string, scenario?: string) => void;
}) {
  const { t } = useText();
  const address = mediaAddress(entry);
  return (
    <button
      type="button"
      className="t-c-ref t-mono t-c-media__address"
      title={t("ui.screens-contents.media-open-record-id", { id: entry.recordId })}
      onClick={() => onOpenRecord?.(entry.recordId, entry.scenarioId ?? undefined)}
    >
      {address}
    </button>
  );
}

function MediaGallery({
  items,
  onOpen,
  onOpenRecord,
}: {
  items: MediaEntry[];
  onOpen?: (key: string) => void;
  onOpenRecord?: (id: string, scenario?: string) => void;
}) {
  const { t } = useText();
  return (
    <ul
      className="t-c-media-grid"
      aria-label={t("ui.screens-contents.media-media")}
      data-testid="media-gallery"
    >
      {items.map((e) => {
        const name = mediaName(e);
        return (
          <li key={e.key} className="t-c-media-card" data-testid="media-card">
            <MediaThumb
              media={e.media}
              label={t("ui.screens-contents.media-open-name", { name })}
              onClick={() => onOpen?.(e.key)}
            />
            <span className="t-c-media-card__name">
              <MediaKindGlyph kind={e.media.kind} />
              <span>{name}</span>
            </span>
            <AddressRef entry={e} onOpenRecord={onOpenRecord} />
          </li>
        );
      })}
    </ul>
  );
}

function MediaPreview({
  entry,
  onOpen,
  onOpenRecord,
}: {
  entry: MediaEntry;
  onOpen?: (key: string) => void;
  onOpenRecord?: (id: string, scenario?: string) => void;
}) {
  const { t } = useText();
  const name = mediaName(entry);
  return (
    <section className="t-raised t-c-media-preview" aria-label={name} data-testid="media-preview">
      <MediaThumb
        key={entry.key}
        media={entry.media}
        size="stage"
        label={t("ui.screens-contents.media-open-name", { name })}
        onClick={() => onOpen?.(entry.key)}
      />
      <span className="t-c-media-preview__name">{name}</span>
      <AddressRef entry={entry} onOpenRecord={onOpenRecord} />
      <span className="t-row t-row--wrap t-c-media-preview__foot">
        <KindLabel entry={entry} />
        <span className="t-spacer" />
        <IconButton
          icon="expand"
          size="small"
          label={t("ui.screens-contents.media-open-name", { name })}
          onClick={() => onOpen?.(entry.key)}
        />
      </span>
    </section>
  );
}

/** Domain, capability, record and scenario, each branch only where a recording
 * hangs below it. */
function MediaTree({
  tree,
  expanded,
  selected,
  onToggle,
  onSelect,
}: {
  tree: MediaTreeDomain[];
  expanded: string[];
  selected: string | null;
  onToggle?: (id: string) => void;
  onSelect?: (key: string) => void;
}) {
  const { t } = useText();
  const open = (id: string) => expanded.includes(id);
  return (
    <ul
      className="t-c-media-tree"
      aria-label={t("ui.screens-contents.media-media-tree")}
      data-testid="media-tree"
    >
      {tree.map((d) => (
        <li key={d.id}>
          <Branch id={d.id} name={d.id} count={d.count} open={open(d.id)} onToggle={onToggle} />
          {open(d.id) ? (
            <ul className="t-c-media-tree__group">
              {d.capabilities.map((c) => (
                <CapabilityNode
                  key={c.id}
                  c={c}
                  open={open}
                  selected={selected}
                  onToggle={onToggle}
                  onSelect={onSelect}
                />
              ))}
            </ul>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

function CapabilityNode({
  c,
  open,
  selected,
  onToggle,
  onSelect,
}: {
  c: MediaTreeCapability;
  open: (id: string) => boolean;
  selected: string | null;
  onToggle?: (id: string) => void;
  onSelect?: (key: string) => void;
}) {
  return (
    <li>
      <Branch id={c.id} name={c.name} count={c.count} open={open(c.id)} onToggle={onToggle} />
      {open(c.id) ? (
        <ul className="t-c-media-tree__group">
          {c.records.map((r) => (
            <RecordNode
              key={r.id}
              r={r}
              open={open(r.id)}
              selected={selected}
              onToggle={onToggle}
              onSelect={onSelect}
            />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

/** A disclosure row: the chevron, the name and the recordings below it. */
function Branch({
  id,
  name,
  meta,
  count,
  open,
  onToggle,
}: {
  id: string;
  name: ReactNode;
  meta?: string;
  count: number;
  open: boolean;
  onToggle?: (id: string) => void;
}) {
  const { number } = useText();
  return (
    <button
      type="button"
      className="t-c-media-tree__row"
      aria-expanded={open}
      onClick={() => onToggle?.(id)}
    >
      <Icon name={open ? "chevronDown" : "chevronRight"} size={14} />
      <span className="t-c-media-tree__name">
        <span>{name}</span>
        {meta ? <span className="t-meta t-mono">{meta}</span> : null}
      </span>
      <span className="t-meta t-num">{number(count)}</span>
    </button>
  );
}

function RecordNode({
  r,
  open,
  selected,
  onToggle,
  onSelect,
}: {
  r: MediaTreeRecord;
  open: boolean;
  selected: string | null;
  onToggle?: (id: string) => void;
  onSelect?: (key: string) => void;
}) {
  const count = r.scenarios.length + (r.own ? 1 : 0);
  const name = r.label ?? r.id.split("/").pop() ?? r.id;
  const leaves = [...(r.own ? [r.own] : []), ...r.scenarios];
  // A record with no scenario recordings is a leaf itself: its own recording.
  if (!r.scenarios.length && r.own)
    return (
      <li>
        <Leaf entry={r.own} name={name} meta={r.id} selected={selected} onSelect={onSelect} />
      </li>
    );
  return (
    <li>
      <Branch id={r.id} name={name} meta={r.id} count={count} open={open} onToggle={onToggle} />
      {open ? (
        <ul className="t-c-media-tree__group">
          {leaves.map((e) => (
            <li key={e.key}>
              <Leaf
                entry={e}
                name={mediaName(e)}
                meta={e.scenarioId ?? undefined}
                selected={selected}
                onSelect={onSelect}
              />
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

function Leaf({
  entry,
  name,
  meta,
  selected,
  onSelect,
}: {
  entry: MediaEntry;
  name: string;
  meta?: string;
  selected: string | null;
  onSelect?: (key: string) => void;
}) {
  return (
    <button
      type="button"
      className="t-c-media-tree__row t-c-media-tree__leaf"
      aria-current={entry.key === selected || undefined}
      onClick={() => onSelect?.(entry.key)}
    >
      <MediaKindGlyph kind={entry.media.kind} size={14} />
      <span className="t-c-media-tree__name">
        <span>{name}</span>
        {meta && meta !== name ? <span className="t-meta t-mono">{meta}</span> : null}
      </span>
    </button>
  );
}

/** Keys that step to the next or the previous recording. */
const NEXT = new Set(["ArrowDown", "ArrowRight", "PageDown"]);
const PREVIOUS = new Set(["ArrowUp", "ArrowLeft", "PageUp"]);
/** Recordings this far from the one in view load; the others wait. */
const NEAR = 2;

/** Every recording full screen, one per screen, scrolled through with the
 * wheel, a swipe, the arrow keys or Page Up and Page Down. */
// @facet: registry/catalogue/media-browser
// @facet-role: primary
export function MediaScrollView({
  items,
  start,
  onClose,
  onOpenRecord,
}: {
  items: MediaEntry[];
  /** The key of the recording shown first. */
  start: string;
  onClose: () => void;
  onOpenRecord?: (id: string, scenario?: string) => void;
}) {
  const { t, number } = useText();
  const dialog = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState(() =>
    Math.max(
      0,
      items.findIndex((e) => e.key === start),
    ),
  );
  const current = Math.min(at, items.length - 1);

  useLayoutEffect(() => {
    const element = dialog.current;
    const trigger = document.activeElement;
    element?.showModal();
    // The keys step from the sheet: it holds the focus, not the first button in the bar.
    list.current?.focus({ preventScroll: true, focusVisible: false } as FocusOptions);
    // The first recording stands in view at once, without a scroll to it.
    list.current?.children[current]?.scrollIntoView?.({ block: "start", behavior: "instant" });
    return () => {
      element?.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
    };
    // Opening runs once; later steps scroll through `step`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const step = (to: number) => {
    const next = Math.min(Math.max(0, to), items.length - 1);
    setAt(next);
    // The sheet's scroll behaviour decides whether it glides: never under reduced motion.
    list.current?.children[next]?.scrollIntoView?.({ block: "start" });
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDialogElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
      return;
    }
    if (event.target instanceof HTMLVideoElement) return;
    const to = NEXT.has(event.key)
      ? current + 1
      : PREVIOUS.has(event.key)
        ? current - 1
        : event.key === "Home"
          ? 0
          : event.key === "End"
            ? items.length - 1
            : null;
    if (to === null) return;
    event.preventDefault();
    step(to);
  };

  // Scrolling by wheel or swipe: the recording filling the sheet is the current one.
  const onScroll = () => {
    const box = list.current;
    if (!box || !box.clientHeight) return;
    const i = Math.round(box.scrollTop / box.clientHeight);
    if (i !== current && i >= 0 && i < items.length) setAt(i);
  };

  return (
    <dialog
      ref={dialog}
      className="t-media-scroll"
      aria-label={t("ui.screens-contents.media-media")}
      data-testid="media-scroll"
      onKeyDown={onKeyDown}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <header className="t-media-scroll__bar">
        <span className="t-media-viewer__kind">
          <Icon name="play" size={14} />
        </span>
        <span className="t-media-scroll__title">{t("ui.screens-contents.media-media")}</span>
        <span className="t-spacer" />
        <span className="t-meta t-num" aria-live="polite" data-testid="media-scroll-at">
          {number(current + 1)} / {number(items.length)}
        </span>
        <IconButton
          icon="up"
          size="small"
          label={t("ui.screens-contents.media-previous-medium")}
          disabled={current === 0}
          onClick={() => step(current - 1)}
        />
        <IconButton
          icon="down"
          size="small"
          label={t("ui.screens-contents.media-next-medium")}
          disabled={current === items.length - 1}
          onClick={() => step(current + 1)}
        />
        <IconButton
          icon="close"
          size="small"
          label={t("ui.screens-contents.media-close-full-screen")}
          onClick={onClose}
        />
      </header>
      <div
        ref={list}
        className="t-media-scroll__list"
        // A scrolling region the keyboard reaches.
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
        tabIndex={0}
        role="group"
        aria-label={t("ui.screens-contents.media-media")}
        onScroll={onScroll}
      >
        {items.map((e, i) => {
          const name = mediaName(e);
          return (
            <section
              key={e.key}
              className="t-media-scroll__slide"
              aria-label={name}
              aria-current={i === current || undefined}
            >
              <div className="t-media-scroll__stage">
                {Math.abs(i - current) <= NEAR ? (
                  <RecordMediaContent media={e.media} controls={i === current} />
                ) : null}
              </div>
              <footer className="t-media-scroll__caption">
                {/* The name leads to the record, at its scenario. */}
                <button
                  type="button"
                  className="t-media-scroll__name"
                  title={t("ui.screens-contents.media-open-record-id", { id: e.recordId })}
                  onClick={() => {
                    onClose();
                    onOpenRecord?.(e.recordId, e.scenarioId ?? undefined);
                  }}
                >
                  {name}
                </button>
                <AddressRef
                  entry={e}
                  onOpenRecord={(id, scenario) => {
                    onClose();
                    onOpenRecord?.(id, scenario);
                  }}
                />
                <KindLabel entry={e} />
              </footer>
            </section>
          );
        })}
      </div>
    </dialog>
  );
}
