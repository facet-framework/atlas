import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Icon, IconButton } from "@facet-tools/ui";
import { cx } from "./parts";
import { useText } from "../text";
import type { GwtStep } from "./model";
import { ScenarioSteps, type RecordExamples } from "./RecordExtras";

export type MediaReference = { src: string; kind: "image" | "video" };

export function RecordMediaContent({
  media,
  controls = false,
}: {
  media: MediaReference;
  controls?: boolean;
}) {
  const { t } = useText();
  const [unavailable, setUnavailable] = useState(false);
  const onError = () => setUnavailable(true);
  if (unavailable) {
    return <span role="status">{t("ui.screens-records.recordmedia-media-unavailable")}</span>;
  }
  if (media.kind === "video") {
    // Authors supply the recording. Its audio and any embedded subtitles are
    // part of the recording rather than something Atlas can generate.
    return (
      // eslint-disable-next-line jsx-a11y/media-has-caption
      <video
        aria-label={t("ui.screens-records.recordmedia-record-video")}
        src={media.src}
        controls={controls}
        muted={!controls}
        preload="metadata"
        playsInline
        onError={onError}
      />
    );
  }
  return (
    <img src={media.src} alt={t("ui.screens-records.recordmedia-record-image")} onError={onError} />
  );
}

type MediaScenario = {
  id: string;
  /** The scenario's declared label; without one its id names it. */
  label?: string;
  media: MediaReference;
  steps: GwtStep[];
  examples?: RecordExamples[] | null;
};

/** The full-screen viewer: the recording large, the scenario it belongs to
 * beside it in full, every recording of the record along the bottom. */
// @facet: registry/records/record-reading
// @facet-role: related
export function RecordMediaViewer({
  media,
  cover,
  recordId,
  recordLabel,
  summary,
  scenarios,
  active,
  render,
  onSelect,
  onClose,
  onOpenScenario,
  onOpenRecord,
}: {
  media: MediaReference;
  cover?: MediaReference;
  /** The record's id, named in the bar. */
  recordId?: string;
  /** The record's declared label, named in its id's place. */
  recordLabel?: string;
  summary: string;
  scenarios: MediaScenario[];
  active?: string;
  render?: (text: string) => ReactNode;
  onSelect: (id: string | null) => void;
  onClose: () => void;
  /** Opens the record at the scenario: its name becomes a link. */
  onOpenScenario?: (id: string) => void;
  /** Opens the record: its name in the bar becomes a link. */
  onOpenRecord?: () => void;
}) {
  const { t } = useText();
  const dialog = useRef<HTMLDialogElement>(null);
  const [expanded, setExpanded] = useState(true);
  useLayoutEffect(() => {
    const element = dialog.current;
    const trigger = document.activeElement;
    element?.showModal();
    return () => {
      element?.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
    };
  }, []);

  // Every recording in reading order: the record's own first, then the scenarios'.
  const items: { id: string | null; name: string; media: MediaReference }[] = [
    ...(cover
      ? [{ id: null, name: t("ui.screens-records.recordmedia-record-media"), media: cover }]
      : []),
    ...scenarios.map(({ id, label, media: m }) => ({ id, name: label ?? id, media: m })),
  ];
  const at = Math.max(
    0,
    items.findIndex(({ id }) => id === (active ?? null)),
  );
  const previous = items[at - 1];
  const next = items[at + 1];
  const scenario = scenarios.find(({ id }) => id === active);
  const onKeyDown = (event: KeyboardEvent<HTMLDialogElement>) => {
    if (event.target instanceof HTMLVideoElement) return;
    const target =
      event.key === "ArrowLeft" ? previous : event.key === "ArrowRight" ? next : undefined;
    if (target) {
      event.preventDefault();
      onSelect(target.id);
    }
  };

  return (
    <dialog
      ref={dialog}
      className="t-media-viewer"
      aria-label={t("ui.screens-records.recordmedia-media-preview")}
      onKeyDown={onKeyDown}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <header className="t-media-viewer__bar">
        <span className="t-media-viewer__kind">
          <Icon name={media.kind === "video" ? "play" : "eye"} size={14} />
        </span>
        <span className="t-media-viewer__title">
          <span className={scenario?.label ? undefined : "t-mono"}>
            {scenario
              ? (scenario.label ?? scenario.id)
              : t("ui.screens-records.recordmedia-record-media")}
          </span>
          {recordId ? (
            onOpenRecord ? (
              <button
                type="button"
                className={cx("t-media-viewer__link t-meta", !recordLabel && "t-mono")}
                onClick={onOpenRecord}
              >
                {recordLabel ?? recordId}
              </button>
            ) : (
              <span className={cx("t-meta", !recordLabel && "t-mono")}>
                {recordLabel ?? recordId}
              </span>
            )
          ) : null}
        </span>
        <span className="t-spacer" />
        {items.length > 1 ? (
          <>
            <span className="t-meta t-num t-media-viewer__at" aria-live="polite">
              {at + 1} / {items.length}
            </span>
            <IconButton
              icon="back"
              size="small"
              label={t("ui.screens-records.recordmedia-previous-scenario")}
              disabled={!previous}
              onClick={() => previous && onSelect(previous.id)}
            />
            <IconButton
              icon="forward"
              size="small"
              label={t("ui.screens-records.recordmedia-next-scenario")}
              disabled={!next}
              onClick={() => next && onSelect(next.id)}
            />
          </>
        ) : null}
        <IconButton
          icon="list"
          size="small"
          pressed={expanded}
          label={
            expanded
              ? t("ui.screens-records.recordmedia-hide-context")
              : t("ui.screens-records.recordmedia-show-context")
          }
          onClick={() => setExpanded(!expanded)}
        />
        <IconButton
          icon="close"
          size="small"
          label={t("ui.screens-records.recordmedia-close-media")}
          onClick={onClose}
        />
      </header>
      <div className="t-media-viewer__body" data-context={expanded ? "open" : "closed"}>
        <div className="t-media-viewer__stage">
          <RecordMediaContent key={media.src} media={media} controls />
        </div>
        {expanded ? (
          <aside className="t-media-viewer__context" aria-live="polite">
            {scenario ? (
              <section key={scenario.id} className="t-media-viewer__scenario">
                <h3 className="t-label">{t("ui.screens-records.recordmedia-scenario")}</h3>
                <h2 className={scenario.label ? undefined : "t-mono"}>
                  {onOpenScenario ? (
                    <button
                      type="button"
                      className="t-media-viewer__link"
                      title={t("ui.screens-records.recordmedia-open-scenario-its-record")}
                      onClick={() => onOpenScenario(scenario.id)}
                    >
                      {scenario.label ?? scenario.id}
                    </button>
                  ) : (
                    (scenario.label ?? scenario.id)
                  )}
                </h2>
                {scenario.label ? <span className="t-mono t-meta">{scenario.id}</span> : null}
                <ScenarioSteps
                  id={scenario.id}
                  steps={scenario.steps}
                  examples={scenario.examples}
                  render={render}
                />
              </section>
            ) : null}
            <section className="t-media-viewer__intent">
              <h3 className="t-label">{t("ui.screens-records.recordmedia-intent")}</h3>
              <p>{summary}</p>
            </section>
          </aside>
        ) : null}
      </div>
      {items.length > 1 ? (
        <ul className="t-media-viewer__rail">
          {items.map((item, i) => (
            <li key={item.id ?? ""}>
              <button
                type="button"
                className="t-media-viewer__pick"
                aria-pressed={i === at}
                aria-label={item.name}
                onClick={() => onSelect(item.id)}
              >
                <span className="t-media-viewer__still" aria-hidden="true">
                  <RecordMediaContent key={item.media.src} media={item.media} />
                  {item.media.kind === "video" ? (
                    <span className="t-media-viewer__play" aria-hidden="true">
                      <Icon name="play" size={10} />
                    </span>
                  ) : null}
                </span>
                <span className={cx("t-media-viewer__name", item.name === item.id && "t-mono")}>
                  {item.name}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </dialog>
  );
}
