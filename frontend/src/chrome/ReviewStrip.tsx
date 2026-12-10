/** The review session's strip under the top bar: scope, progress, stale
 * entries, the next step and the ways on. */

import { useTranslation } from "react-i18next";
import type { ReactNode } from "react";
import { Button, Icon, Meter, Toast, ToastRegion } from "@facet-tools/ui";
import { nameClass, useNames } from "@/screens/names";

/** The command that turns the staged changes into a branch. */
export const APPLY_COMMAND = "facet review apply";

export type ReviewStripProps = {
  /** Domain, capability or record ID; empty for the whole registry. */
  scope: string;
  done: number;
  total: number;
  stale: number;
  /** Opens the first stale entry's scenario. */
  onStale?: () => void;
  /** Opens the next unconfirmed scenario; absent when every one is confirmed. */
  onNext?: () => void;
  onEnd: () => void;
};

// @facet: workspace/hosting/source-review
// @facet-role: primary
/** Drawn across Atlas while a review session runs. The next step is a command
 * to select, not a button that copies it. */
export function ReviewStrip({
  scope,
  done,
  total,
  stale,
  onStale,
  onNext,
  onEnd,
}: ReviewStripProps) {
  const { t } = useTranslation();
  // A record scope shows its declared label; an area or capability stays as written.
  const names = useNames();
  const label = scope ? names.record(scope) : undefined;
  return (
    <section
      className="t-atlas-review"
      aria-label={t("ui.chrome.reviewstrip-review-session")}
      data-testid="review-strip"
    >
      <span className="t-atlas-review__title">
        <Icon name="checklist" size={16} />
        <span>{t("ui.chrome.reviewstrip-review")}</span>
        <span className={nameClass(label, "t-atlas-review__scope")}>
          {label ?? (scope || t("ui.chrome.reviewstrip-all-records"))}
        </span>
      </span>
      <span className="t-atlas-review__meter">
        <Meter
          value={total ? done / total : null}
          tone={done === total ? "ok" : "signal"}
          thin
          label={t("ui.chrome.reviewstrip-confirmed-scope")}
        />
        <span className="t-num t-atlas-review__figures" data-testid="review-progress">
          {t("ui.chrome.reviewstrip-done-total-confirmed", { done, total })}
        </span>
      </span>
      {stale ? (
        <Button
          size="small"
          variant="quiet"
          icon="warning"
          data-testid="review-stale"
          title={t("ui.chrome.reviewstrip-record-changed-since-staged")}
          onClick={onStale}
        >
          {t("ui.chrome.reviewstrip-count-stale", { count: stale })}
        </Button>
      ) : null}
      <span className="t-atlas-review__next">
        <span className="t-meta">{t("ui.chrome.reviewstrip-then-run")}</span>
        <code className="t-atlas-review__command" data-testid="review-command">
          {APPLY_COMMAND}
        </code>
      </span>
      <Button
        size="small"
        variant="primary"
        iconAfter="forward"
        data-testid="review-next"
        disabledReason={onNext ? undefined : t("ui.chrome.reviewstrip-every-scenario-confirmed")}
        onClick={onNext}
      >
        {t("ui.chrome.reviewstrip-next-unconfirmed")}
      </Button>
      <Button size="small" variant="quiet" data-testid="review-end" onClick={onEnd}>
        {t("ui.chrome.reviewstrip-end-review")}
      </Button>
    </section>
  );
}

/** Something the review could not do, said once. */
export type ReviewNoticeProps = {
  tone: "bad" | "neutral";
  children: ReactNode;
  /** Drops a staged change whose scenario the record no longer has. */
  onDrop?: () => void;
  onDismissed: () => void;
};

// @facet: workspace/hosting/source-review
// @facet-role: primary
/** A refused review change, or a scenario the strip could not open. */
export function ReviewNotice({ tone, children, onDrop, onDismissed }: ReviewNoticeProps) {
  const { t } = useTranslation();
  return (
    <ToastRegion>
      <Toast
        tone={tone}
        duration={onDrop ? null : 8}
        onDismissed={onDismissed}
        action={
          onDrop ? (
            <Button size="small" variant="quiet" data-testid="review-drop" onClick={onDrop}>
              {t("ui.chrome.reviewstrip-drop-staged-change")}
            </Button>
          ) : undefined
        }
      >
        <span data-testid="review-notice">{children}</span>
      </Toast>
    </ToastRegion>
  );
}
