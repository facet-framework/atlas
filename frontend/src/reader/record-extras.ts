/** What the record page reads from a record beyond the record's base fields:
 * an Outline's examples, `contract.business_rules`, `intent.decision_records`,
 * a deviation's reason and the host's cycle report — and the targets the
 * lookup beside the page shows. */

import type { AtlasModel, FacetRecord } from "@/model";
import type { records } from "@/screens";
import type { DerivedModel } from "@/derive";
import { lifecycleOf } from "./derive-reader";

type Raw = Record<string, unknown>;

const isObject = (v: unknown): v is Raw => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const cell = (v: unknown): string => (v == null ? "" : typeof v === "string" ? v : String(v));
const strings = (v: unknown): string[] | null => (Array.isArray(v) ? v.map(cell) : null);

/** A scenario's declared `source`; any other value reads as none. */
function scenarioSource(value: unknown): records.RecordScenario["source"] {
  return value === "owner" || value === "code-review" ? value : undefined;
}

function rawScenario(rec: Pick<FacetRecord, "doc">, id: string): Raw | null {
  const contract = rec.doc.contract;
  if (!isObject(contract) || !Array.isArray(contract.scenarios)) return null;
  const s = (contract.scenarios as unknown[]).find((x) => isObject(x) && x.id === id);
  return isObject(s) ? s : null;
}

/** A scenario's `examples` blocks, in record order. A block that declares no
 * columns stands under the columns of the first block that does. */

// @facet: registry/records/scenario-outline-reading
// @facet-role: primary
export function exampleBlocks(
  rec: Pick<FacetRecord, "doc">,
  scenarioId: string,
): records.RecordExamples[] {
  const s = rawScenario(rec, scenarioId);
  if (!s || !Array.isArray(s.examples)) return [];
  const blocks = (s.examples as unknown[]).filter(isObject);
  const inherited = blocks.map((b) => strings(b.columns)).find((c) => c && c.length) ?? [];
  return blocks.map((b) => {
    const own = strings(b.columns);
    return {
      name: cell(b.name),
      columns: own && own.length ? own : inherited,
      rows: Array.isArray(b.rows) ? b.rows.map((r) => strings(r) ?? [cell(r)]) : [],
    };
  });
}

/** `contract.business_rules` in record order; `null` when the record does not
 * carry the field. Entries without an id or a known kind are skipped, and
 * completeness is read only on a table. */

// @facet: registry/records/business-rules
// @facet-role: primary
export function businessRules(
  rec: Pick<FacetRecord, "doc" | "scenarios">,
): records.RecordBusinessRule[] | null {
  const contract = rec.doc.contract;
  if (!isObject(contract) || !("business_rules" in contract)) return null;
  const list = contract.business_rules;
  if (!Array.isArray(list)) return [];
  const declared = new Set(rec.scenarios.map((s) => s.id));
  const labelOf = new Map(rec.scenarios.flatMap((s) => (s.label ? [[s.id, s.label]] : [])));
  const out: records.RecordBusinessRule[] = [];
  for (const entry of list as unknown[]) {
    if (!isObject(entry)) continue;
    const id = str(entry.id);
    const kind = entry.kind;
    if (!id || (kind !== "table" && kind !== "formula")) continue;
    const c = entry.completeness;
    out.push({
      id,
      kind,
      states: str(entry.states),
      model: str(entry.model),
      element: str(entry.element),
      completeness: kind === "table" && (c === "claimed" || c === "not-claimed") ? c : null,
      cases: (Array.isArray(entry.scenarios) ? (entry.scenarios as unknown[]) : [])
        .filter((x): x is string => typeof x === "string")
        .map((sid) => {
          const label = labelOf.get(sid);
          return label
            ? { id: sid, label, declared: declared.has(sid) }
            : { id: sid, declared: declared.has(sid) };
        }),
    });
  }
  return out;
}

/** `contract.processes` in record order; empty when the record carries none.
 * An entry without an id, a model or an element names no step and is skipped. */

// @facet: registry/records/process-references
// @facet-role: primary
export function processRefs(
  rec: Pick<FacetRecord, "doc" | "scenarios">,
): records.RecordProcessRef[] {
  const contract = rec.doc.contract;
  if (!isObject(contract) || !Array.isArray(contract.processes)) return [];
  const declared = new Set(rec.scenarios.map((s) => s.id));
  const labelOf = new Map(rec.scenarios.flatMap((s) => (s.label ? [[s.id, s.label]] : [])));
  const out: records.RecordProcessRef[] = [];
  for (const entry of contract.processes as unknown[]) {
    if (!isObject(entry)) continue;
    const id = str(entry.id);
    const model = str(entry.model);
    const element = str(entry.element);
    if (!id || !model || !element) continue;
    out.push({
      id,
      states: str(entry.states),
      model,
      element,
      cases: (Array.isArray(entry.scenarios) ? (entry.scenarios as unknown[]) : [])
        .filter((x): x is string => typeof x === "string")
        .map((sid) => {
          const label = labelOf.get(sid);
          return label
            ? { id: sid, label, declared: declared.has(sid) }
            : { id: sid, declared: declared.has(sid) };
        }),
    });
  }
  return out;
}

/** `intent.decision_records` in record order; `null` when the record does not
 * carry the field, which is not the same as an empty list. */

// @facet: registry/records/decision-records
// @facet-role: primary
export function decisionsOf(rec: Pick<FacetRecord, "doc">): records.RecordDecision[] | null {
  const intent = rec.doc.intent;
  if (!isObject(intent) || !("decision_records" in intent)) return null;
  const list = intent.decision_records;
  if (!Array.isArray(list)) return [];
  return (list as unknown[])
    .filter((x): x is string => typeof x === "string" && x.trim() !== "")
    .map((target) => ({ target }));
}

const VIDEO = /\.(mp4|webm)$/;

/** The recording a feature declares as `media` (on itself or on a scenario),
 * as the reader loads it through the host; none for another record kind or
 * a value that is not a path. */
export function recordMedia(
  rec: Pick<FacetRecord, "kind" | "path">,
  value: unknown,
): records.MediaReference | undefined {
  return rec.kind === "feature" && typeof value === "string" && value
    ? {
        src: "/api/record-media?" + new URLSearchParams({ record: rec.path, path: value }),
        kind: VIDEO.test(value) ? "video" : "image",
      }
    : undefined;
}

/** The `media` a scenario of the record declares, as written. */
export function scenarioMedia(rec: Pick<FacetRecord, "doc">, id: string): unknown {
  return rawScenario(rec, id)?.media;
}

/** How many recordings a feature carries, its own and its scenarios', by kind;
 * null when it carries none. */
export function mediaKindsOf(
  model: AtlasModel,
  id: string,
): { images: number; videos: number } | null {
  const rec = model.byId[id];
  if (!rec || rec.kind !== "feature") return null;
  const contract = rec.doc.contract;
  const scenarios =
    isObject(contract) && Array.isArray(contract.scenarios)
      ? (contract.scenarios as unknown[])
      : [];
  const found = [rec.doc.media, ...scenarios.map((s) => (isObject(s) ? s.media : undefined))]
    .map((value) => recordMedia(rec, value))
    .filter((m): m is records.MediaReference => m !== undefined);
  if (!found.length) return null;
  const videos = found.filter((m) => m.kind === "video").length;
  return { images: found.length - videos, videos };
}

/** The record with everything this file reads added: examples, rule cases
 * and deviation reasons on the scenarios, the rules, decisions and cycle flag
 * on the record. */

export function withDeclarations(
  model: AtlasModel,
  record: records.RecordDetails,
): records.RecordDetails {
  const rec = model.byId[record.id];
  if (!rec) return record;
  const rules = businessRules(rec);
  const media = (value: unknown) => recordMedia(rec, value);
  return {
    ...record,
    media: media(rec.doc.media),
    scenarios: record.scenarios.map((s) => {
      const source = rec.scenarios.find((x) => x.id === s.id);
      return {
        ...s,
        media: media(rawScenario(rec, s.id)?.media),
        examples: exampleBlocks(rec, s.id),
        caseOf: (rules ?? [])
          .filter((r) => r.cases.some((c) => c.id === s.id))
          .map((r) => ({ id: r.id, states: r.states })),
        deviation: source?.deviation?.reason || null,
        source: scenarioSource(rawScenario(rec, s.id)?.source),
      };
    }),
    businessRules: rules,
    processes: processRefs(rec),
    decisions: decisionsOf(rec),
    cyclic: model.cyclic.includes(rec.id),
  };
}

/** What the lookup beside the record shows. */
export type LookupRequest = { kind: "term" | "record"; id: string };

/** The lookup's target: a glossary term with its category and the records
 * using it, or a referenced record with the features that refer to it. */

// @facet: registry/catalogue/reference-lookup
// @facet-role: related
export function lookupTarget(
  model: AtlasModel,
  derived: DerivedModel,
  req: LookupRequest,
): records.LookupTarget {
  if (req.kind === "term") {
    const g = derived.glossary;
    const entry = g?.terms.find((x) => x.term === req.id);
    if (!g || !entry) return { kind: "missing", what: "term", id: req.id };
    const group = g.groups?.find((x) => x.terms.includes(entry.term));
    return {
      kind: "term",
      term: entry.term,
      definition: entry.definition,
      category: !g.groups
        ? null
        : group
          ? {
              label: group.declared ? (group.title ?? group.id) : group.id,
              declared: group.declared,
            }
          : "unassigned",
      renderings: Object.entries(entry.renderings).map(([k, v]) => `${k}: ${v}`),
      records: g.usedBy[entry.term] ?? [],
    };
  }
  const rec = model.byId[req.id];
  if (!rec) return { kind: "missing", what: "record", id: req.id };
  const featureReferences = model.features
    .filter(
      (f) =>
        f.relatedPolicies.includes(rec.id) ||
        f.relatedAssumptions.includes(rec.id) ||
        f.relatedEntities.includes(rec.id) ||
        f.dependsOn.includes(rec.id),
    )
    .map((f) => f.id);
  const referredBy = [
    ...new Set([...featureReferences, ...(rec.kind === "assumption" ? rec.referencedBy : [])]),
  ].sort();
  return {
    kind: "record",
    id: rec.id,
    recordKind: rec.kind,
    lifecycle: lifecycleOf(rec),
    summary: rec.summary,
    referredBy,
  };
}
