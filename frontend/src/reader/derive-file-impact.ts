/** What a source file carries: the records anchored in it, the tests their
 * verification names, and the records that depend on them further along
 * `lineage.depends_on`. Everything is read from the model; nothing is counted
 * twice under another name. */

import type { AtlasModel, FacetRecord } from "@/model";
import { short } from "@/derive";
import { anchoredPaths } from "./derive-reader";

/** A lifecycle the reader should see on a counted row; an active feature carries none. */
export type ImpactLifecycle = "planned" | "deprecated";

/** A record with an anchor in the file. */
export type ImpactRecord = {
  id: string;
  slug: string;
  domain: string;
  lifecycle?: ImpactLifecycle;
  /** Every scenario of the record's contract. */
  scenarios: number;
  /** Scenarios no test in `verification` names. */
  untested: number;
};

/** A record that depends on the file's records without an anchor of its own in it. */
export type IndirectRecord = {
  id: string;
  slug: string;
  domain: string;
  lifecycle?: ImpactLifecycle;
  /** The record it depends on, one step closer to the file. */
  via: string;
};

/** A test file named in the anchored records' verification. */
export type AlarmTest = {
  file: string;
  /** Distinct tests in the file. */
  tests: number;
};

export type FileImpact = {
  path: string;
  direct: ImpactRecord[];
  /** Records anchored in the file that do not count: policies, assumptions,
   * data entities and features out of service. */
  uncounted: string[];
  indirect: IndirectRecord[];
  scenarios: number;
  untested: number;
  alarms: AlarmTest[];
};

/** The file part of a test id: `path/to/file.spec.ts::name` names `path/to/file.spec.ts`. */
export function testFileOf(id: string): string {
  const cut = id.indexOf("::");
  return (cut < 0 ? id : id.slice(0, cut)).trim();
}

/** Lifecycles that put a record out of service; such a record counts nowhere here. */
const RETIRED = new Set(["superseded", "retired", "removed"]);

/** Whether `id` counts as a feature of the file: a feature record (not a
 * policy, assumption or data entity) that is neither superseded nor in the
 * graveyard. Planned and deprecated features count, marked by their lifecycle. */
export function countedFeature(model: AtlasModel, id: string): FacetRecord | null {
  const rec = model.byId[id];
  if (!rec || rec.kind !== "feature") return null;
  if (RETIRED.has(rec.lifecycle) || rec.supersededBy || /(^|\/)graveyard\//.test(rec.path))
    return null;
  return rec;
}

const badgeOf = (rec: FacetRecord): ImpactLifecycle | undefined =>
  rec.lifecycle === "planned" || rec.lifecycle === "deprecated" ? rec.lifecycle : undefined;

const byDomain = (a: { domain: string; id: string }, b: { domain: string; id: string }) =>
  a.domain.localeCompare(b.domain) || a.id.localeCompare(b.id);

/** The records anchored in `path`, the alarm tests and the indirect dependents. */

// @facet: registry/coverage/file-impact
// @facet-role: primary
export function fileImpact(model: AtlasModel, path: string): FileImpact {
  const counted = new Set<string>();
  const uncounted = new Set<string>();
  for (const a of model.anchorPairs) {
    if (a.path !== path) continue;
    (countedFeature(model, a.id) ? counted : uncounted).add(a.id);
  }
  const anchored: FacetRecord[] = [...counted].map((id) => model.byId[id]);
  const direct: ImpactRecord[] = anchored
    .map((rec) => ({
      id: rec.id,
      slug: short(rec.id),
      domain: rec.domain,
      lifecycle: badgeOf(rec),
      scenarios: rec.scenarios.length,
      untested: rec.scenarios.filter((s) => s.tests.length === 0).length,
    }))
    .sort(byDomain);

  // `edges` runs from the needed record to the one that needs it, the same
  // declarations the dependency network draws, in both declared directions.
  const dependents = new Map<string, string[]>();
  for (const e of model.edges) {
    // The walk runs through counted features only: a policy or a retired
    // record is neither listed nor followed.
    if (!countedFeature(model, e.from) || !countedFeature(model, e.to)) continue;
    dependents.set(e.from, [...(dependents.get(e.from) ?? []), e.to]);
  }
  const seen = new Set(direct.map((d) => d.id));
  const indirect: IndirectRecord[] = [];
  // Breadth first from the anchored records, in their listed order, so each
  // dependent is reached by its shortest chain.
  let frontier = direct.map((d) => d.id);
  while (frontier.length) {
    const next: string[] = [];
    for (const from of frontier)
      for (const to of [...(dependents.get(from) ?? [])].sort()) {
        if (seen.has(to)) continue;
        seen.add(to);
        const rec = model.byId[to];
        indirect.push({
          id: to,
          slug: short(to),
          domain: rec.domain,
          lifecycle: badgeOf(rec),
          via: from,
        });
        next.push(to);
      }
    frontier = next;
  }

  const alarms = new Map<string, Set<string>>();
  for (const rec of anchored)
    for (const test of rec.tests) {
      const file = testFileOf(test.id);
      if (!file) continue;
      const tests = alarms.get(file) ?? new Set<string>();
      tests.add(test.id);
      alarms.set(file, tests);
    }

  return {
    path,
    direct,
    uncounted: [...uncounted].sort(),
    indirect,
    scenarios: direct.reduce((n, d) => n + d.scenarios, 0),
    untested: direct.reduce((n, d) => n + d.untested, 0),
    alarms: [...alarms.entries()]
      .map(([file, tests]) => ({ file, tests: tests.size }))
      .sort((a, b) => b.tests - a.tests || a.file.localeCompare(b.file)),
  };
}

/** Every file with at least one anchor of a counted feature, with how many features it carries. */
export function impactFiles(model: AtlasModel): { path: string; features: number }[] {
  const counts = new Map<string, Set<string>>();
  for (const a of model.anchorPairs) {
    if (!countedFeature(model, a.id)) continue;
    const set = counts.get(a.path) ?? new Set<string>();
    set.add(a.id);
    counts.set(a.path, set);
  }
  return anchoredPaths(model)
    .filter((p) => counts.has(p))
    .map((p) => ({ path: p, features: counts.get(p)!.size }));
}
