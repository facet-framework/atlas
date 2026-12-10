/** Which scenarios the owner confirmed, for every place that marks it. While
 * the reader can stage review changes, a staged change that is not stale
 * decides: confirmed when it stages `owner`, not when it stages anything
 * else. Without one the record decides: confirmed when it declares
 * `source: owner`. A stale change is not applied, so it counts as not staged,
 * whatever it stages. Scenarios with a deviation are never counted. */

import type { AtlasModel } from "@/model";
import type { FeatureView } from "@/screens/frame/model";
import type { RecordDetails } from "@/screens/records/RecordDetailsPage";
import type { ReviewState } from "./review";
import { declaredSource } from "./review-progress";

/** The confirmed scenario IDs of each record, and the records whose every
 * scenario without a deviation is confirmed. */
export type ConfirmedIndex = {
  scenarios: ReadonlyMap<string, ReadonlySet<string>>;
  records: ReadonlySet<string>;
};

// @facet: workspace/hosting/confirmed-check
// @facet-role: primary
export function confirmedIndex(model: AtlasModel, state: ReviewState | undefined): ConfirmedIndex {
  const scenarios = new Map<string, Set<string>>();
  const records = new Set<string>();
  const staged = new Map(
    (state?.entries ?? []).filter((e) => !e.stale).map((e) => [`${e.id}\n${e.scenario}`, e.to]),
  );
  for (const rec of model.recs) {
    const done = new Set<string>();
    let counted = 0;
    for (const s of rec.scenarios) {
      if (s.deviation) continue;
      counted++;
      const to = staged.get(`${rec.id}\n${s.id}`);
      if ((to ?? declaredSource(rec, s.id)) === "owner") done.add(s.id);
    }
    scenarios.set(rec.id, done);
    if (counted && done.size === counted) records.add(rec.id);
  }
  return { scenarios, records };
}

const NONE: ReadonlySet<string> = new Set();
const confirmedOf = (index: ConfirmedIndex, id: string) => index.scenarios.get(id) ?? NONE;

/** The views with a check per mosaic cell and for the whole record. */
export function withConfirmedFeatures(
  features: FeatureView[],
  index: ConfirmedIndex,
): FeatureView[] {
  return features.map((f) => {
    const done = confirmedOf(index, f.id);
    return {
      ...f,
      confirmed: f.scenarioIds?.map((id) => done.has(id)),
      ownerConfirmed: index.records.has(f.id),
    };
  });
}

/** A record page's scenarios with their check, and the record's own. */
export function withConfirmedScenarios<T extends Pick<RecordDetails, "id" | "scenarios">>(
  record: T,
  index: ConfirmedIndex,
): T & { confirmed: boolean } {
  const done = confirmedOf(index, record.id);
  return {
    ...record,
    confirmed: index.records.has(record.id),
    scenarios: record.scenarios.map((s) => ({ ...s, confirmed: done.has(s.id) })),
  };
}

/** Whether one scenario of a record is confirmed. */
export const scenarioConfirmed = (index: ConfirmedIndex, record: string, scenario: string) =>
  confirmedOf(index, record).has(scenario);
