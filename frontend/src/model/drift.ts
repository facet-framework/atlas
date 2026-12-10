/** What the drift comparison of a scan measured. */

import type { AtlasModel } from "./types";

/** The commit the drift comparison ran against, as the scan reports it. */
export type DriftBaseline = {
  ref?: string;
  kind?: "head" | "accepted" | "explicit";
  commit?: string;
  status?: "ok" | "no-baseline" | "unavailable" | "no-repository";
  acceptedAt?: string;
  outcome?: string;
};

/** One lost implementation reference (`facet.ReferenceChange`). */
export type ReferenceChange = {
  kind: "deleted" | "renamed" | "anchor-removed";
  id: string;
  path: string;
  evidence: "baseline" | "private-sidecar";
  surviving: number;
};

export type DriftComparison = {
  /** One line per source repository, or one for the registry; empty when the scan names none. */
  baselines: { repository: string | null; baseline: DriftBaseline }[];
  /** Whether every comparison could be made; an undetermined one is never quiet. */
  determined: boolean;
  /** References lost since the baseline: deleted files and removed anchors. */
  lost: ReferenceChange[];
};

/** What the drift list was compared against, and what got lost on the way. */

export function driftComparison(model: AtlasModel): DriftComparison {
  const raw = model.scan as {
    driftBaseline?: DriftBaseline;
    driftRepositories?: { path: string; baseline: DriftBaseline }[];
    referenceChanges?: ReferenceChange[];
  };
  const repositories = raw.driftRepositories ?? [];
  const baselines = repositories.length
    ? repositories.map((r) => ({ repository: r.path, baseline: r.baseline }))
    : raw.driftBaseline
      ? [{ repository: null, baseline: raw.driftBaseline }]
      : [];
  const ok = (b: DriftBaseline) => !b.status || b.status === "ok";
  return {
    baselines,
    determined: baselines.every((b) => ok(b.baseline)),
    // A rename that carried its anchor along lost nothing.
    lost: (raw.referenceChanges ?? []).filter((r) => r.kind !== "renamed"),
  };
}

/** Whether the scan measured drift. A scan that sent no drift list measured
 * nothing; an empty list from a comparison that could not be made (no git
 * baseline) is just as unmeasured, so it is not "no drift". Every surface that
 * says "no drift" or shows a drift figure asks here. */

export function driftMeasured(model: AtlasModel): boolean {
  const drift = model.scan.drift;
  return drift !== undefined && (drift.length > 0 || driftComparison(model).determined);
}
