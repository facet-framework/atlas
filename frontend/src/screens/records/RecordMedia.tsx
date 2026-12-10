import { useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { Button } from "@facet-tools/ui";
import { useText } from "../text";
import { STEP_LABEL, type GwtStep } from "./model";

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

type MediaScenario = { id: string; media: MediaReference; steps: GwtStep[] };

// @facet: registry/records/record-reading
// @facet-role: related
export function RecordMediaViewer({
  media,
  cover,
  summary,
  scenarios,
  active,
  onSelect,
  onClose,
}: {
  media: MediaReference;
  cover?: MediaReference;
  summary: string;
  scenarios: MediaScenario[];
  active?: string;
  onSelect: (id: string | null) => void;
  onClose: () => void;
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

  const index = scenarios.findIndex(({ id }) => id === active);
  const previous = scenarios[index < 0 ? scenarios.length - 1 : index - 1];
  const next = scenarios[index + 1];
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
      className="t-record-media__viewer"
      aria-label={t("ui.screens-records.recordmedia-media-preview")}
      onKeyDown={onKeyDown}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <div className="t-record-media__toolbar">
        <Button pressed={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded
            ? t("ui.screens-records.recordmedia-hide-context")
            : t("ui.screens-records.recordmedia-show-context")}
        </Button>
        {cover && active ? (
          <Button onClick={() => onSelect(null)}>
            {t("ui.screens-records.recordmedia-record-media")}
          </Button>
        ) : null}
        <span className="t-spacer" />
        {scenarios.length > 0 ? (
          <>
            <Button disabled={!previous} onClick={() => previous && onSelect(previous.id)}>
              {t("ui.screens-records.recordmedia-previous-scenario")}
            </Button>
            <Button disabled={!next} onClick={() => next && onSelect(next.id)}>
              {t("ui.screens-records.recordmedia-next-scenario")}
            </Button>
          </>
        ) : null}
        <Button onClick={onClose}>{t("ui.screens-records.recordmedia-close-media")}</Button>
      </div>
      <div className="t-record-media__body">
        {expanded ? (
          <aside className="t-record-media__context">
            <h2>{t("ui.screens-records.recordmedia-intent")}</h2>
            <p>{summary}</p>
            {active ? (
              <section aria-live="polite">
                <h3>{active}</h3>
                {scenarios[index]?.steps.map(({ kw, text }, i) => (
                  <p key={i}>
                    <strong>{t(STEP_LABEL[kw])}</strong> {text}
                  </p>
                ))}
              </section>
            ) : null}
          </aside>
        ) : null}
        <div className="t-record-media__stage">
          <RecordMediaContent key={media.src} media={media} controls />
        </div>
      </div>
    </dialog>
  );
}
