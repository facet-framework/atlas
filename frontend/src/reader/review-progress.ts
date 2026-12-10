/** What the reader shows of a review: each scenario's source with its staged
 * change, the one action its glyph offers, and a session's progress. */

import type { AtlasModel, FacetRecord } from "@/model";
import {
  isConfirmed,
  markAction,
  needsConfirmation,
  type MarkKind,
  type ScenarioMark,
} from "@/screens/records/ScenarioSource";
import type { ReviewController, ReviewEntry, ReviewState, ScenarioSource } from "./review";

/** The scenario fields a mark is read from. */
export type MarkedScenario = {
  id: string;
  source?: ScenarioSource;
  deviation?: string | null;
};

export function scenarioMark(
  state: ReviewState | undefined,
  record: string,
  s: MarkedScenario,
): ScenarioMark {
  const entry = state?.entries.find((e) => e.id === record && e.scenario === s.id);
  const declared = s.source;
  let kind: MarkKind;
  if (entry?.to === "owner") kind = "staged";
  else if (entry && declared === "owner") kind = "withdrawing";
  else if (entry) kind = entry.to === "code-review" ? "code-review" : "none";
  else kind = declared === "owner" ? "confirmed" : (declared ?? "none");
  return {
    kind,
    to: entry?.to,
    pending: !!entry,
    stale: !!entry?.stale,
    locked: !!s.deviation,
  };
}

// @facet: workspace/hosting/source-review
// @facet-role: primary
/** Carries out the one action a scenario's glyph offers (`markAction`): a
 * stale change is staged again against the record as it is now, a staged
 * change is withdrawn, a confirmed scenario is staged back to no source,
 * anything else is staged as confirmed by the owner. A scenario with a
 * deviation cannot be confirmed. */
export function toggleMark(
  review: Pick<ReviewController, "setSource" | "clearSource">,
  record: string,
  scenario: string,
  mark: ScenarioMark,
) {
  switch (markAction(mark)) {
    case "restage":
      if (mark.to) review.setSource(record, scenario, mark.to);
      return;
    case "undo":
      return review.clearSource(record, scenario);
    case "withdraw":
      return review.setSource(record, scenario, "none");
    case "confirm":
      return review.setSource(record, scenario, "owner");
    case "locked":
      return;
  }
}

/** Does a record ID lie under a session scope? An empty scope is everything. */
export const inScope = (id: string, scope: string) =>
  !scope || id === scope || id.startsWith(scope + "/");

export function declaredSource(rec: FacetRecord, scenario: string): ScenarioSource | undefined {
  const contract = rec.doc.contract;
  if (!contract || typeof contract !== "object" || Array.isArray(contract)) return undefined;
  const list = (contract as Record<string, unknown>).scenarios;
  if (!Array.isArray(list)) return undefined;
  const raw = list.find(
    (x): x is Record<string, unknown> => !!x && typeof x === "object" && x.id === scenario,
  );
  return raw?.source === "owner" || raw?.source === "code-review" ? raw.source : undefined;
}

/** A scenario of a record. */
export type ScenarioRef = { record: string; scenario: string };

export type ScopeProgress = {
  scope: string;
  /** Scenarios in scope without a deviation: the ones the owner can confirm. */
  total: number;
  /** Of those, the confirmed ones: declared, or staged and not stale. */
  done: number;
  /** Staged changes in scope whose record changed since. */
  stale: ReviewEntry[];
  /** Every scenario in scope that can be confirmed, in reading order. */
  order: ScenarioRef[];
  /** Of those, the ones that still need the owner, in the same order. */
  open: ScenarioRef[];
};

// @facet: workspace/hosting/source-review
// @facet-role: primary
/** The session's progress over the scenarios its scope covers. */
export function scopeProgress(model: AtlasModel, state: ReviewState): ScopeProgress {
  const scope = state.session.scope;
  let done = 0;
  const order: ScenarioRef[] = [];
  const open: ScenarioRef[] = [];
  const records = model.recs
    .filter((r) => inScope(r.id, scope))
    .sort((a, b) => a.id.localeCompare(b.id));
  for (const rec of records) {
    for (const s of rec.scenarios) {
      if (s.deviation) continue;
      const at = { record: rec.id, scenario: s.id };
      order.push(at);
      const mark = scenarioMark(state, rec.id, { id: s.id, source: declaredSource(rec, s.id) });
      if (isConfirmed(mark)) done++;
      else if (needsConfirmation(mark)) open.push(at);
    }
  }
  const stale = state.entries.filter((e) => e.stale && inScope(e.id, scope));
  return { scope, total: order.length, done, stale, order, open };
}

/**
 * The first of `among` after the reader's place in `order`, wrapping round to
 * the start. The place is a scenario, or a record whose scenarios all count
 * as after it; `null` starts at the beginning.
 */
export function nextAfter<T extends { record: string; scenario?: string }>(
  order: readonly ScenarioRef[],
  among: readonly T[],
  at: { record: string; scenario?: string } | null,
): T | null {
  if (!among.length) return null;
  const rank = (x: { record: string; scenario?: string }) => {
    const i = order.findIndex((o) => o.record === x.record && o.scenario === x.scenario);
    if (i >= 0) return i;
    // Not in the order (a record, or a scenario no longer there): just before
    // the record's first scenario, else after the records sorted before it.
    const first = order.findIndex((o) => o.record === x.record);
    if (first >= 0) return first - 0.5;
    const later = order.findIndex((o) => o.record.localeCompare(x.record) > 0);
    return (later < 0 ? order.length : later) - 0.5;
  };
  // `among` comes in the order it was staged; the walk follows reading order.
  const inOrder = [...among].sort((a, b) => rank(a) - rank(b));
  if (!at) return inOrder[0];
  const here = rank(at);
  return inOrder.find((x) => rank(x) > here) ?? inOrder[0];
}

/** How long a record page may take to draw before the scenario counts as
 * missing. */
const OPEN_PATIENCE_MS = 10_000;

/** Opens a record on its scenarios and brings one scenario into view once
 * the page has drawn it. `onMissing` runs when the record's scenarios are
 * drawn without that scenario, or the page never draws them. */
export function openScenario(
  go: (path: string) => void,
  path: string,
  target: ScenarioRef,
  onMissing?: () => void,
) {
  go(path);
  const until = Date.now() + OPEN_PATIENCE_MS;
  // A few frames for the page to draw the reset filters before a drawn
  // section without the card counts.
  let settled = 0;
  const escape = (v: string) => v.replace(/["\\]/g, "\\$&");
  const find = () => {
    const card = document.querySelector<HTMLElement>(
      `[data-testid="scenario-${escape(target.scenario)}"]`,
    );
    if (card) {
      card.scrollIntoView?.({ block: "center" });
      card.tabIndex = -1;
      card.focus({ preventScroll: true });
      return;
    }
    // The cards render with their section: once the record's scenarios are
    // there without this one, it is not on the record.
    const drawn = document.querySelector(
      `[data-testid="record"][data-record-id="${escape(target.record)}"] [data-testid="section-promises"]`,
    );
    if ((drawn && ++settled > 3) || Date.now() > until) onMissing?.();
    else requestAnimationFrame(find);
  };
  requestAnimationFrame(find);
}
