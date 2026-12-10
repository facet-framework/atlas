/** Where a scenario's statement came from, staged review changes included,
 * and the glyph that confirms or withdraws it. */

import { Icon, type IconName } from "@facet-tools/ui";
import { useText } from "../text";

/** Where a scenario stands, staged changes included. */
export type MarkKind =
  /** The record declares `source: owner`. */
  | "confirmed"
  /** An owner confirmation is staged and waits for `facet review apply`. */
  | "staged"
  /** The record declares `source: owner`, and removing it is staged. */
  | "withdrawing"
  /** Derived from reading the code; nobody confirmed it. */
  | "code-review"
  /** The record names no source. */
  | "none";

export type ScenarioMark = {
  kind: MarkKind;
  /** What the staged change sets, when one exists. */
  to?: "owner" | "code-review" | "none";
  /** A change is staged for the scenario; `kind` is what it sets. */
  pending?: boolean;
  /** The record changed since the change was staged; apply skips it. */
  stale: boolean;
  /** The scenario declares a deviation, beside which `source: owner` is invalid. */
  locked: boolean;
};

/** Which scenarios the source filter lets through. */
export type SourceFilter = "all" | "open" | "confirmed";

/** The review state of a record's scenarios, as the page draws it. */
export type ScenarioReview = {
  /** The mark of each scenario, by scenario ID. */
  marks: Readonly<Record<string, ScenarioMark>>;
  /** Presses a scenario's glyph; without it the glyphs only show the state. */
  onMark?: (scenario: string) => void;
  busy?: boolean;
  filter: SourceFilter;
  onFilter?: (filter: SourceFilter) => void;
};

/** Confirmed now, or once the staged changes are applied. A stale
 * confirmation is not: apply skips it. */
export const isConfirmed = (mark: ScenarioMark) =>
  mark.kind === "confirmed" || (mark.kind === "staged" && !mark.stale);

/** Still needs the owner. */
export const needsConfirmation = (mark: ScenarioMark) =>
  !isConfirmed(mark) && mark.kind !== "withdrawing" && !mark.locked;

/** What pressing the glyph does. An owner confirmation staged beside a
 * deviation can only be withdrawn: staging it again would be refused. */
export function markAction(
  mark: ScenarioMark,
): "restage" | "confirm" | "withdraw" | "undo" | "locked" {
  if (mark.locked && mark.to === "owner") return "undo";
  if (mark.stale && mark.to) return "restage";
  if (mark.pending || mark.kind === "staged" || mark.kind === "withdrawing") return "undo";
  if (mark.kind === "confirmed") return "withdraw";
  return mark.locked ? "locked" : "confirm";
}

const KIND_LABEL: Record<MarkKind, string> = {
  confirmed: "ui.screens-records.scenariosource-confirmed-owner",
  staged: "ui.screens-records.scenariosource-confirmation-staged",
  withdrawing: "ui.screens-records.scenariosource-withdrawal-staged",
  "code-review": "ui.screens-records.scenariosource-code-review",
  none: "ui.screens-records.scenariosource-no-source",
};

const ACTION_LABEL = {
  restage: "ui.screens-records.scenariosource-stage-again",
  confirm: "ui.screens-records.scenariosource-confirm-owner",
  withdraw: "ui.screens-records.scenariosource-withdraw-confirmation",
  undo: "ui.screens-records.scenariosource-undo-staged-change",
  locked: "ui.screens-records.scenariosource-deviation-declared",
} as const;

const KIND_ICON: Record<MarkKind, IconName> = {
  confirmed: "shield",
  staged: "check",
  withdrawing: "rotateLeft",
  "code-review": "eye",
  none: "minus",
};

// @facet: workspace/hosting/source-review
// @facet-role: primary
/** A round glyph at the end of a scenario card's head: its source state, and
 * with `onPress` the control that confirms, withdraws or stages it again. */
export function SourceGlyph({
  scenario,
  mark,
  busy,
  onPress,
}: {
  scenario: string;
  mark: ScenarioMark;
  busy?: boolean;
  onPress?: () => void;
}) {
  const { t } = useText();
  // A staged change to code review or to no source is named as staged.
  const restated = mark.pending && (mark.kind === "code-review" || mark.kind === "none");
  const parts = [t(KIND_LABEL[mark.kind])];
  if (restated) parts.push(t("ui.screens-records.scenariosource-change-staged"));
  if (mark.stale) parts.push(t("ui.screens-records.scenariosource-record-changed-since-staged"));
  if (mark.locked && mark.to === "owner")
    parts.push(t("ui.screens-records.scenariosource-deviation-declared"));
  const state = parts.join(" · ");
  const action = markAction(mark);
  const name = onPress ? `${state} · ${t(ACTION_LABEL[action])}` : state;
  const common = {
    className: "t-b-source",
    "data-kind": mark.kind,
    "data-stale": mark.stale || undefined,
    "data-pending": restated || undefined,
    "data-testid": `source-${scenario}`,
    title: name,
  };
  const icon = <Icon name={mark.stale ? "warning" : KIND_ICON[mark.kind]} size={12} />;
  if (!onPress)
    return (
      <span {...common} role="img" aria-label={name}>
        {icon}
      </span>
    );
  const locked = action === "locked";
  return (
    <button
      {...common}
      type="button"
      aria-label={name}
      aria-pressed={isConfirmed(mark)}
      aria-disabled={locked || busy || undefined}
      onClick={() => {
        if (!locked && !busy) onPress();
      }}
    >
      {icon}
    </button>
  );
}
