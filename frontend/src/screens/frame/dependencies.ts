/** Who depends on whom across a boundary: the `lineage.depends_on` edges of
 * the listed features, grouped by owning team or by domain. Plain data, so the
 * matrix view and its specs share one derivation. */

import type { FeatureView } from "./model";

export type MatrixAxis = "team" | "domain";

/** One declared dependency: `dependent` names `provider` in `lineage.depends_on`. */
export type DependencyEdge = { dependent: FeatureView; provider: FeatureView };

/** A row or column. `id` is null for the records without an owning team: they
 * form their own group and are never assigned to a guessed one. */
export type MatrixGroup = { id: string | null };

export type DependencyMatrix = {
  groups: MatrixGroup[];
  /** `cells[row][col]`: the edges from a feature in column group `col` (the
   * dependent) to a feature in row group `row` (the provider). */
  cells: DependencyEdge[][][];
  /** The largest edge count off the diagonal; zero when nothing crosses. */
  maxAcross: number;
};

/** Every edge between two listed features, once per pair, in list order.
 * The model's normalized dependencies include legacy reverse declarations.
 * The matrix skips self-dependencies and dependencies on IDs
 * outside the list because their other end cannot be placed in a group. */
export function dependencyEdges(features: FeatureView[]): DependencyEdge[] {
  const byId = new Map(features.map((f) => [f.id, f]));
  const out: DependencyEdge[] = [];
  for (const dependent of features) {
    for (const id of new Set(dependent.dependsOn ?? [])) {
      const provider = byId.get(id);
      if (provider && provider.id !== dependent.id) out.push({ dependent, provider });
    }
  }
  return out;
}

/** How many distinct `depends_on` ids of `features` name no record in `known`:
 * the edges the matrix cannot draw because their other end is not listed. */
export function unlistedDependencies(features: FeatureView[], known: readonly string[]): number {
  const ids = new Set(known);
  let n = 0;
  for (const f of features) for (const id of new Set(f.dependsOn ?? [])) if (!ids.has(id)) n++;
  return n;
}

/** The group a feature belongs to on an axis. */
export function groupOf(f: FeatureView, axis: MatrixAxis): string | null {
  return axis === "team" ? f.owner || null : f.domain;
}

/** The distinct owning teams of `features`, null standing for the records
 * without one. With a single entry the team axis has nothing to compare. */
export function teamsOf(features: FeatureView[]): (string | null)[] {
  return [...new Set(features.map((f) => groupOf(f, "team")))];
}

/** The matrix on one axis. Teams are ordered by name with "no owner" last;
 * domains follow `domainOrder` (the taxonomy), then any further domain by name.
 * Every group holding a listed feature has a row and a column. */
// @facet: registry/coverage/dependency-matrix
// @facet-role: primary
export function dependencyMatrix(
  features: FeatureView[],
  axis: MatrixAxis,
  domainOrder: string[] = [],
): DependencyMatrix {
  const present = new Set(features.map((f) => groupOf(f, axis)));
  const named = [...present].filter((g): g is string => g !== null);
  let ids: (string | null)[];
  if (axis === "domain") {
    const declared = domainOrder.filter((d) => present.has(d));
    const rest = named.filter((d) => !domainOrder.includes(d)).sort();
    ids = [...declared, ...rest];
  } else {
    ids = named.sort();
  }
  if (present.has(null)) ids.push(null);
  const index = new Map(ids.map((g, i) => [g, i]));
  const cells: DependencyEdge[][][] = ids.map(() => ids.map(() => []));
  for (const e of dependencyEdges(features)) {
    const row = index.get(groupOf(e.provider, axis))!;
    const col = index.get(groupOf(e.dependent, axis))!;
    cells[row][col].push(e);
  }
  let maxAcross = 0;
  cells.forEach((r, i) =>
    r.forEach((c, j) => {
      if (i !== j) maxAcross = Math.max(maxAcross, c.length);
    }),
  );
  return { groups: ids.map((id) => ({ id })), cells, maxAcross };
}

/** The headline figures: edges whose two ends belong to different teams (a
 * record without an owner counts as its own team), and features that at least
 * one feature of another domain depends on. */
export function boundaryFigures(features: FeatureView[]): {
  acrossTeams: number;
  carriedAcrossDomains: number;
} {
  const edges = dependencyEdges(features);
  const acrossTeams = edges.filter(
    (e) => groupOf(e.dependent, "team") !== groupOf(e.provider, "team"),
  ).length;
  const carried = new Set(
    edges.filter((e) => e.dependent.domain !== e.provider.domain).map((e) => e.provider.id),
  );
  return { acrossTeams, carriedAcrossDomains: carried.size };
}
