import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { Badge, Icon, IconButton } from "@facet-tools/ui";
import { cx } from "./parts";
import { useText } from "../text";
import { RecordMediaContent, type MediaReference } from "./RecordMedia";
import type { GwtStep } from "./model";

/** One recording on the page: the record's own (`scenario: null`) or a scenario's. */
export type MediaItem = {
  scenario: string | null;
  label: string;
  media: MediaReference;
  steps?: GwtStep[];
};

/** Counts of a record's media, for lists and tables. */
export type MediaCount = { images: number; videos: number };

function ImageGlyph({ size = 12 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <circle cx="9" cy="10" r="2" />
      <path d="M21 16l-5-5-10 9" />
    </svg>
  );
}

/** The kind of a recording as a glyph: play for a video, a picture for an image. */
export function MediaKindGlyph({
  kind,
  size = 12,
}: {
  kind: MediaReference["kind"];
  size?: number;
}) {
  return kind === "video" ? <Icon name="play" size={size} /> : <ImageGlyph size={size} />;
}

/** A scenario's mark that it carries a recording; with `onClick` it opens it. */
// @facet: registry/records/record-reading
// @facet-role: related
export function MediaMark({
  kind,
  label,
  onClick,
}: {
  kind: MediaReference["kind"];
  label?: string;
  onClick?: () => void;
}) {
  const { t } = useText();
  const body = (
    <>
      <MediaKindGlyph kind={kind} />
      {kind === "video"
        ? t("ui.screens-records.recordmedialayouts-video")
        : t("ui.screens-records.recordmedialayouts-image")}
    </>
  );
  if (!onClick)
    return (
      <Badge plain tone="signal">
        {body}
      </Badge>
    );
  return (
    <button
      type="button"
      className="t-media-mark"
      aria-label={label}
      title={label}
      onClick={onClick}
    >
      {body}
    </button>
  );
}

/** A record's media in a list row or table cell; nothing when it has none. */
// @facet: registry/records/record-browser
// @facet-role: related
export function MediaCountBadge({ count }: { count?: MediaCount }) {
  const { plural } = useText();
  if (!count || count.images + count.videos === 0) return null;
  const label = [
    count.videos ? plural("ui.screens-records.recordmedialayouts-count-videos", count.videos) : "",
    count.images ? plural("ui.screens-records.recordmedialayouts-count-images", count.images) : "",
  ]
    .filter(Boolean)
    .join(", ");
  return (
    <span className="t-media-count" title={label} aria-label={label}>
      {count.videos ? (
        <span className="t-media-count__part">
          <MediaKindGlyph kind="video" />
          <span className="t-num">{count.videos}</span>
        </span>
      ) : null}
      {count.images ? (
        <span className="t-media-count__part">
          <MediaKindGlyph kind="image" />
          <span className="t-num">{count.images}</span>
        </span>
      ) : null}
    </span>
  );
}

/** A recording as a still: the image, or a video's first frame with a play mark. */
export function MediaThumb({
  media,
  label,
  selected,
  onClick,
  size = "card",
}: {
  media: MediaReference;
  label: string;
  selected?: boolean;
  onClick?: () => void;
  size?: "card" | "strip" | "stage";
}) {
  const body = (
    <>
      <RecordMediaContent key={media.src} media={media} />
      {media.kind === "video" ? (
        <span className="t-media-thumb__play" aria-hidden="true">
          <Icon name="play" size={size === "stage" ? 20 : 12} />
        </span>
      ) : null}
    </>
  );
  if (!onClick)
    return <span className={cx("t-media-thumb", `t-media-thumb--${size}`)}>{body}</span>;
  return (
    <button
      type="button"
      className={cx("t-media-thumb", `t-media-thumb--${size}`)}
      aria-label={label}
      aria-pressed={selected}
      onClick={onClick}
    >
      {body}
    </button>
  );
}

/** Every recording of the record in one row, the record's own first. */
// @facet: registry/records/record-reading
// @facet-role: related
export function MediaFilmstrip({
  items,
  active,
  scenarioTotal,
  onSelect,
}: {
  items: MediaItem[];
  active: string | null;
  scenarioTotal: number;
  onSelect: (scenario: string | null) => void;
}) {
  const { t } = useText();
  const recorded = items.filter((i) => i.scenario).length;
  return (
    <div className="t-media-strip">
      <ul
        className="t-media-strip__items"
        aria-label={t("ui.screens-records.recordmedialayouts-media")}
      >
        {items.map((item) => (
          <li key={item.scenario ?? ""}>
            <button
              type="button"
              className="t-media-strip__item"
              aria-pressed={item.scenario === active}
              onClick={() => onSelect(item.scenario)}
            >
              <MediaThumb media={item.media} label={item.label} size="strip" />
              <span className="t-media-strip__label">{item.label}</span>
            </button>
          </li>
        ))}
      </ul>
      <span className="t-meta t-media-strip__count">
        {t("ui.screens-records.recordmedialayouts-recorded-total-scenarios-media", {
          recorded,
          total: scenarioTotal,
        })}
      </span>
    </div>
  );
}

/** The scenario list with a stage beside it that shows the recording of the
 * scenario nearest the middle of the viewport. */
// @facet: registry/records/record-reading
// @facet-role: related
export function MediaStageLayout({
  items,
  active,
  onActive,
  onFull,
  onHide,
  children,
}: {
  items: MediaItem[];
  active: string | null;
  onActive: (scenario: string | null) => void;
  onFull: () => void;
  /** Fold the stage away; the scenarios take the whole width. */
  onHide?: () => void;
  /** The scenario cards; each card with a recording carries `data-media-scenario`. */
  children: ReactNode;
}) {
  const { t } = useText();
  const list = useRef<HTMLDivElement>(null);
  const current = items.find((i) => i.scenario === active) ?? items[0];
  const follow = useRef(onActive);
  useLayoutEffect(() => {
    follow.current = onActive;
  });
  const watched = items.map((i) => i.scenario ?? "").join("\n");

  useEffect(() => {
    const root = list.current;
    if (!root || typeof IntersectionObserver === "undefined") return;
    // A band across the middle of the viewport: the card in it is the one being read.
    const observer = new IntersectionObserver(
      (entries) => {
        const hit = entries.find((e) => e.isIntersecting);
        const id = hit?.target.getAttribute("data-media-scenario");
        if (id) follow.current(id);
      },
      { rootMargin: "-45% 0px -45% 0px" },
    );
    const watch = () =>
      root
        .querySelectorAll<HTMLElement>("[data-media-scenario]")
        .forEach((card) => observer.observe(card));
    watch();
    // A filter mounts the cards it brings back as new elements: watch those too.
    const added = typeof MutationObserver === "undefined" ? null : new MutationObserver(watch);
    added?.observe(root, { childList: true, subtree: true });
    return () => {
      added?.disconnect();
      observer.disconnect();
    };
  }, [watched]);

  if (!current) return <>{children}</>;
  return (
    <div className="t-media-stage-layout">
      <div ref={list} className="t-media-stage-layout__list">
        {children}
      </div>
      <aside
        className="t-media-stage"
        aria-label={t("ui.screens-records.recordmedialayouts-media")}
      >
        <div className="t-media-stage__head">
          <MediaKindGlyph kind={current.media.kind} />
          <span key={current.label} className="t-media-stage__title" aria-live="polite">
            {current.label}
          </span>
          {onHide ? (
            <IconButton
              icon="close"
              size="small"
              label={t("ui.screens-records.recordmedialayouts-hide-media")}
              onClick={onHide}
            />
          ) : null}
        </div>
        <div className="t-media-stage__screen">
          <RecordMediaContent key={current.media.src} media={current.media} controls />
        </div>
        <div className="t-media-stage__foot">
          <ul className="t-media-stage__thumbs">
            {items.map((item) => (
              <li key={item.scenario ?? ""}>
                <MediaThumb
                  media={item.media}
                  label={item.label}
                  size="strip"
                  selected={item === current}
                  onClick={() => onActive(item.scenario)}
                />
              </li>
            ))}
          </ul>
          <button
            type="button"
            className="t-media-stage__full"
            aria-label={t("ui.screens-records.recordmedialayouts-full-screen")}
            title={t("ui.screens-records.recordmedialayouts-full-screen")}
            onClick={onFull}
          >
            <Icon name="expand" size={14} />
          </button>
        </div>
      </aside>
    </div>
  );
}

/** A record's recordings in a card of their own: one large, playable in place,
 * the others as stills to switch to, and the way to the full-screen viewer. */
// @facet: registry/records/record-reading
// @facet-role: related
export function RecordMediaCard({
  items,
  active,
  onActive,
  onFull,
}: {
  items: MediaItem[];
  /** The recording shown, by scenario (`null`: the record's own). */
  active: string | null;
  onActive: (scenario: string | null) => void;
  onFull: () => void;
}) {
  const { t } = useText();
  const current = items.find((i) => i.scenario === active) ?? items[0];
  if (!current) return null;
  return (
    <section
      className="t-raised t-media-card"
      aria-label={t("ui.screens-records.recordmedialayouts-media")}
      data-testid="selection-media"
    >
      <header className="t-media-card__head">
        <span className="t-eyebrow">{t("ui.screens-records.recordmedialayouts-media")}</span>
        <span className="t-spacer" />
        <IconButton
          icon="expand"
          size="small"
          label={t("ui.screens-records.recordmedialayouts-full-screen")}
          onClick={onFull}
        />
      </header>
      <div className="t-media-card__screen">
        <RecordMediaContent key={current.media.src} media={current.media} controls />
      </div>
      <span key={current.label} className="t-media-card__title t-mono">
        <MediaKindGlyph kind={current.media.kind} />
        {current.label}
      </span>
      {items.length > 1 ? (
        <ul className="t-media-card__thumbs">
          {items.map((item) => (
            <li key={item.scenario ?? ""}>
              <MediaThumb
                media={item.media}
                label={item.label}
                size="strip"
                selected={item === current}
                onClick={() => onActive(item.scenario)}
              />
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
