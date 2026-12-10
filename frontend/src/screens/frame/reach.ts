/** Reach and net of features: which features many others stand on while few
 * tests hold them. Plain data, so the page and its tests share one derivation. */

import type { FeatureView } from "./model";

/** A feature carrying at least this many others counts as wide-reaching. */
export const REACH_THRESHOLD = 10;

export type ReachPoint = {
  feature: FeatureView;
  /** Features that depend on this one, directly or through others (itself excluded). */
  reach: number;
  /** Mean distinct test files per scenario. */
  net: number;
  inThinCoverage: boolean;
};

export type ReachModel = {
  /** Features with at least one scenario, plotted. */
  points: ReachPoint[];
  /** Median net of the plotted features; `null` when none is plotted. */
  median: number | null;
  /** Thin-coverage features: highest reach first, then thinner net, then id. */
  thinCoverage: ReachPoint[];
  /** Features left out because they have no scenario. */
  withoutScenarios: number;
  /** Widest reach of any feature, plotted or not. */
  widestReach: number;
};

/** For each feature, the number of features that reach it through
 * `lineage.depends_on`, transitively. Ids outside the list carry no one; a
 * cycle counts each dependent once and never the feature itself. */
export function reachOf(features: FeatureView[]): Map<string, number> {
  const known = new Set(features.map((f) => f.id));
  const dependents = new Map<string, string[]>();
  for (const f of features)
    for (const dep of f.dependsOn ?? []) {
      if (!known.has(dep) || dep === f.id) continue;
      const list = dependents.get(dep) ?? [];
      list.push(f.id);
      dependents.set(dep, list);
    }
  const out = new Map<string, number>();
  for (const f of features) {
    const seen = new Set<string>();
    const stack = [f.id];
    while (stack.length) {
      const id = stack.pop()!;
      for (const d of dependents.get(id) ?? [])
        if (!seen.has(d)) {
          seen.add(d);
          stack.push(d);
        }
    }
    seen.delete(f.id);
    out.set(f.id, seen.size);
  }
  return out;
}

/** The middle value; the mean of the two middle values for an even count. */
export function median(values: number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Mean distinct test files per scenario, or `null` without scenarios. Declared
 * deviations are left out before this point, as in every scenario count. */
export function netOf(f: FeatureView): number | null {
  const files = f.scenarioTestFiles ?? [];
  if (!files.length) return null;
  return files.reduce((a, n) => a + n, 0) / files.length;
}

/** Reach, net and the thin-coverage zone (reach ≥ 10 and net below the median) of
 * the features of type `feature`; assumptions take no part. */
// @facet: registry/coverage/product-reach
// @facet-role: primary
export function reachModel(all: FeatureView[]): ReachModel {
  const features = all.filter((f) => f.type === "feature");
  const reach = reachOf(features);
  let withoutScenarios = 0;
  const measured: { feature: FeatureView; reach: number; net: number }[] = [];
  for (const f of features) {
    const net = netOf(f);
    if (net == null) {
      withoutScenarios += 1;
      continue;
    }
    measured.push({ feature: f, reach: reach.get(f.id) ?? 0, net });
  }
  const mid = median(measured.map((p) => p.net));
  const points = measured.map((p) => ({
    ...p,
    inThinCoverage: mid != null && p.reach >= REACH_THRESHOLD && p.net < mid,
  }));
  const thinCoverage = points
    .filter((p) => p.inThinCoverage)
    .sort(
      (a, b) =>
        b.reach - a.reach ||
        a.net - b.net ||
        (a.feature.id < b.feature.id ? -1 : a.feature.id > b.feature.id ? 1 : 0),
    );
  const widestReach = Math.max(0, ...reach.values());
  return { points, median: mid, thinCoverage, withoutScenarios, widestReach };
}
