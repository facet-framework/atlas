// Compact facts about one record for the pinned panel: how much the record
// says beyond its scenarios, as counts. Background only: the panel is an
// extension frame and receives these, the page's content script never does.
// Test claims and results are left out: the extension explains the interface,
// it does not report on tests.
// @facet: workspace/hosting/inspect-overlay
// @facet-role: related
import { parse } from "yaml";

const ID = /^[a-z0-9][a-z0-9._-]*(\/[a-z0-9][a-z0-9._-]*)+$/;

const yaml = (value) => {
  if (typeof value !== "string") return value ?? null;
  try {
    return parse(value);
  } catch {
    return null;
  }
};
const text = (value) =>
  typeof value === "string" || typeof value === "number" ? String(value).trim() : "";
const list = (value) => (Array.isArray(value) ? value : []);
const ids = (value) => list(value).map(text).filter(Boolean);

const validField = (field) => {
  if (typeof field !== "string") return false;
  const name = field.startsWith("contract.scenarios.")
    ? field.slice("contract.scenarios.".length)
    : field;
  return name !== "" && !name.includes(".");
};

/** A configured `extensions` value with its malformed suffixes left out. */
function normalise(value) {
  const out = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return out;
  for (const [suffix, fields] of Object.entries(value))
    if (Array.isArray(fields) && fields.every(validField)) out[suffix] = fields;
  return out;
}

/**
 * A registry's effective `extensions` from the parsed .facetrc: the registry
 * entry's own whenever the key is present (null or {} mean none), which
 * replaces the project default; otherwise the project's.
 */
export function effectiveExtensions(rc, registry) {
  const entry = rc?.registries?.[registry ?? ""];
  if (entry && typeof entry === "object" && "extensions" in entry)
    return normalise(entry.extensions);
  return normalise(rc?.extensions);
}

/**
 * The extension configuration that applies to a record path: in a workspace
 * the product with the longest matching name, otherwise the registry's.
 */
function extensionConfig(corpus, path) {
  const product = list(corpus?.workspace?.products)
    .filter((p) => typeof p?.name === "string" && path.startsWith(`${p.name}/`))
    .sort((a, b) => b.name.length - a.name.length)[0];
  if (product) return normalise(product.extensions);
  return effectiveExtensions(yaml(corpus?.facetrc) ?? {}, corpus?.scan?.registry);
}

/**
 * The record with the top-level fields its extension files
 * (`corpus.recordExtensions[path]`) carry for it: only the fields the
 * configuration assigns to each suffix. A field the record already has keeps
 * the record's value; scenario fields do not change any count here.
 */
function withExtensions(record, extensions, config) {
  if (!record || typeof record !== "object" || !extensions || typeof extensions !== "object")
    return record;
  for (const [suffix, raw] of Object.entries(extensions)) {
    const extension = yaml(raw);
    if (!extension || typeof extension !== "object" || Array.isArray(extension)) continue;
    for (const field of list(config?.[suffix]))
      if (typeof field === "string" && !field.includes(".") && field in extension && !(field in record))
        record[field] = extension[field];
  }
  return record;
}

/** Records of the corpus by the id they declare, with their extensions merged in. */
function recordsById(corpus) {
  const out = new Map();
  for (const [path, raw] of Object.entries(corpus?.records ?? {})) {
    const record = withExtensions(
      yaml(raw),
      corpus?.recordExtensions?.[path],
      extensionConfig(corpus, path),
    );
    const id = record?.id;
    if (typeof id === "string" && ID.test(id) && !out.has(id)) out.set(id, record);
  }
  return out;
}

/**
 * Answered knowledge slots out of those the record declares, counted as
 * Atlas's record page counts them: every key under knowledge is a slot, and
 * a slot is answered when its answer is present and not empty.
 */
function knowledge(record) {
  const slots = record?.knowledge;
  if (!slots || typeof slots !== "object" || Array.isArray(slots)) return null;
  const declared = Object.values(slots);
  const answered = declared.filter((slot) => {
    const answer = slot && typeof slot === "object" ? slot.answer : undefined;
    return answer != null && String(answer) !== "";
  }).length;
  return { answered, total: declared.length };
}

/** Ids from the record's own list plus records of a type that name it. */
function linked(records, own, matches) {
  const out = new Set(own.filter((id) => ID.test(id)));
  for (const [other, record] of records) if (matches(other, record)) out.add(other);
  return out.size;
}

/**
 * The facts the panel shows for the record `id`, in display order, each with
 * a kind and a count (knowledge also with its total, lifecycle and owner with
 * a value). Facts the record has no data for are left out. `null` when the
 * corpus does not have the record.
 */
export function recordFacts(corpus, id) {
  if (!ID.test(id || "")) return null;
  const records = recordsById(corpus);
  const record = records.get(id);
  if (!record) return null;
  const lineage = record.lineage ?? {};
  const domain = id.split("/")[0];
  const named = (field) => ids(lineage[field]);
  const facts = [];
  const count = (kind, n) => {
    if (n > 0) facts.push({ kind, count: n });
  };
  if (text(record.lifecycle)) facts.push({ kind: "lifecycle", value: text(record.lifecycle) });
  const team = text(lineage.owner?.team);
  if (team) facts.push({ kind: "owner", value: team });
  const known = knowledge(record);
  if (known?.total) facts.push({ kind: "knowledge", count: known.answered, total: known.total });
  count("scenarios", list(record.contract?.scenarios).length);
  count("rules", list(record.contract?.business_rules).length);
  const anchors = list(corpus?.scan?.anchors?.[id]).filter((a) => typeof a?.path === "string");
  count("files", new Set(anchors.map((a) => a.path)).size);
  count(
    "surfaces",
    list(corpus?.scan?.surfaces).filter((s) => s?.feature === id).length,
  );
  count(
    "related",
    new Set(
      [...named("depends_on"), ...named("depended_on_by"), text(lineage.superseded_by)].filter(
        (v) => ID.test(v) && v !== id,
      ),
    ).size,
  );
  count(
    "policies",
    linked(records, named("related_policies"), (other, r) =>
      other.startsWith("policy/") &&
      (ids(r?.scope?.governs_features).includes(id) || ids(r?.scope?.governs_domains).includes(domain)),
    ),
  );
  count(
    "assumptions",
    linked(records, named("related_assumptions"), (other, r) =>
      other.startsWith("assumption/") && ids(r?.referenced_by).includes(id),
    ),
  );
  count(
    "data",
    linked(records, named("related_data_entities"), (other, r) =>
      other.startsWith("data/") && [...ids(r?.read_by), ...ids(r?.mutated_by)].includes(id),
    ),
  );
  count("decisions", ids(record.intent?.decision_records).length);
  const variants = record.variants;
  count("variants", variants && typeof variants === "object" ? Object.keys(variants).length : 0);
  count("flags", list(record.flags).length);
  count("tickets", list(lineage.tickets).length);
  return facts;
}
