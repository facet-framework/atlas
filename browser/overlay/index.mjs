// Builds the overlay's compact index from a corpus: per record what explains
// it to a reader. Background only: the content script receives the index,
// never the corpus.
// @facet: workspace/hosting/inspect-overlay
// @facet-role: related
import { parse } from "yaml";
import { isSurfaceToken } from "./model.mjs";

const FEATURE_ID = /^[a-z0-9][a-z0-9._-]*(\/[a-z0-9][a-z0-9._-]*)+$/;

/**
 * The registry name Core gives a corpus's records: "" for a single registry,
 * whatever .facetrc's `name` says. Only declared `registries` have names.
 * `served` is the registry the local facet ui reports serving (the repo
 * state's `registry`, set by `facet ui --registry`); it counts only when it
 * is one of them.
 * Otherwise it is Core's primary registry, the first name in sorted order.
 */
export function registryName(corpus, served = "") {
  const rc = corpus?.facetrc;
  try {
    const config = typeof rc === "string" ? parse(rc) : rc;
    const registries = config?.registries;
    if (!registries || typeof registries !== "object" || Array.isArray(registries)) return "";
    const names = Object.keys(registries);
    if (typeof served === "string" && served && names.includes(served)) return served;
    return names.sort()[0] ?? "";
  } catch {
    return "";
  }
}

const REGISTRY_NAME = /^[a-z0-9][a-z0-9._-]*$/;

/**
 * The products of a combined workspace corpus (`facet ui` over a
 * `workspace:` without `--registry`), or null for any other corpus. Its
 * merged .facetrc declares no registries, so a reference's prefix is checked
 * against the products instead: `prefixes` maps each prefix that names
 * exactly one product to that product, `owners` each record id to the
 * product that declares it. A prefix is a product name or a member's local
 * registry name, the one its own source uses; a name that denotes two
 * products is left out, so it names none.
 */
export function workspaceOf(corpus) {
  const products = corpus?.workspace?.products;
  if (!Array.isArray(products) || products.length === 0) return null;
  const named = new Map(); // prefix → products it denotes
  const owners = {};
  const denote = (prefix, product) => {
    if (!REGISTRY_NAME.test(prefix)) return;
    if (!named.has(prefix)) named.set(prefix, new Set());
    named.get(prefix).add(product);
  };
  for (const product of products) {
    const name = product?.name;
    if (typeof name !== "string" || !REGISTRY_NAME.test(name)) continue;
    denote(name, name);
    if (typeof product.registry === "string" && product.registry) denote(product.registry, name);
    for (const id of Array.isArray(product.records) ? product.records : [])
      if (typeof id === "string" && !Object.hasOwn(owners, id)) owners[id] = name;
  }
  const prefixes = {};
  for (const [prefix, denoted] of named)
    if (denoted.size === 1) prefixes[prefix] = [...denoted][0];
  return { prefixes, owners };
}

/**
 * Builds the compact index the content script receives: per record its
 * summary, its scenarios with their statements and the primary anchor. Never
 * the corpus itself. In a combined workspace each record also names its
 * product and `meta.workspace.prefixes` the prefixes a reference may carry.
 */
export function buildIndex(corpus, meta = {}) {
  const features = {};
  const workspace = workspaceOf(corpus);
  const anchors = corpus?.scan?.anchors ?? {};
  // The corpus keys records by their file; the record names its own id.
  for (const raw of Object.values(corpus?.records ?? {})) {
    let record;
    try {
      record = typeof raw === "string" ? parse(raw) : raw;
    } catch {
      continue;
    }
    const id = record?.id;
    if (typeof id !== "string" || !FEATURE_ID.test(id) || features[id]) continue;
    const scenarios = (record.contract?.scenarios ?? [])
      .filter((s) => s && typeof s.id === "string")
      .map((s) => ({ id: s.id, statement: String(s.statement ?? "").trim() }));
    const list = Array.isArray(anchors[id]) ? anchors[id] : [];
    const primary = list.find((a) => a.role === "primary") ?? list[0];
    features[id] = {
      id,
      summary: String(record.intent?.summary ?? "").trim(),
      lifecycle: record.lifecycle ?? "",
      scenarios,
      // The corpus comes from whichever service answers on the paired origin;
      // the line is rendered into markup, so only a number is passed on.
      anchor: primary ? { path: primary.path, line: Number.isSafeInteger(primary.line) ? primary.line : 0 } : null,
    };
    if (workspace) features[id].product = workspace.owners[id] ?? "";
  }
  const surfaces = Array.isArray(corpus?.scan?.surfaces)
    ? corpus.scan.surfaces.length
    : 0;
  return {
    meta: {
      ...meta,
      surfaces,
      ...(workspace ? { workspace: { prefixes: workspace.prefixes } } : {}),
    },
    features,
  };
}

// Core's readable reference grammar for a map target (registry/surface.go
// surfaceValueRe): three-segment feature ids starting with a letter, and
// only spaces or tabs around the commas between scenarios. Applied to the
// value as written, without trimming.
const CORE_TARGET =
  /^(?:([a-z][a-z0-9-]*):)?([a-z][a-z0-9-]*\/[a-z][a-z0-9-]*\/[a-z][a-z0-9-]+)(?:#([a-z][a-z0-9-]*(?:[ \t]*,[ \t]*[a-z][a-z0-9-]*)*))?$/;

const WHITESPACE = " \t\n\r";
const skipSpace = (text, i) => {
  while (i < text.length && WHITESPACE.includes(text[i])) i++;
  return i;
};
const skipString = (text, i) => {
  for (i++; text[i] !== '"'; i++) if (text[i] === "\\") i++;
  return i + 1;
};
// Skips one value of text that JSON.parse already accepted.
function skipValue(text, i) {
  if (text[i] === '"') return skipString(text, i);
  if (text[i] === "{" || text[i] === "[") {
    for (let depth = 0; ; ) {
      const c = text[i];
      if (c === '"') {
        i = skipString(text, i);
        continue;
      }
      if (c === "{" || c === "[") depth++;
      else if ((c === "}" || c === "]") && --depth === 0) return i + 1;
      i++;
    }
  }
  while (i < text.length && !",]}".includes(text[i]) && !WHITESPACE.includes(text[i])) i++;
  return i;
}
/**
 * The members of the valid JSON object at text[i], in written order and with
 * repeated keys kept: JSON.parse keeps only the last, while Core rejects any
 * repeated key and needs the number as written.
 */
function members(text, i) {
  const out = [];
  i = skipSpace(text, i + 1);
  if (text[i] === "}") return out;
  for (;;) {
    const keyStart = i;
    i = skipString(text, i);
    const key = JSON.parse(text.slice(keyStart, i));
    i = skipSpace(text, skipSpace(text, i) + 1);
    const valueStart = i;
    i = skipValue(text, i);
    out.push({ key, raw: text.slice(valueStart, i) });
    i = skipSpace(text, i);
    if (text[i] !== ",") return out;
    i = skipSpace(text, i + 1);
  }
}

/**
 * Reads a registry's private `surface-refs.json` and accepts exactly what
 * Core's LoadSurfaceMap accepts: one object whose keys are `version` and
 * `refs`, in lower case and each once; `version` the integer 1 as written;
 * `refs` an object whose keys are canonical opaque tokens, each once, and
 * whose values are strings in Core's readable grammar, untrimmed, naming each
 * scenario once and no registry or `registry`: the selected `.facetrc`
 * registries key, "" for a single registry. No key repeats anywhere. Anything
 * else makes the whole map unavailable (null), so every token stays unmapped
 * instead of failing the page.
 *
 * Background only: the content script asks for the tokens it shows and never
 * sees the map.
 */
export function surfaceTargets(source, registry) {
  if (typeof source !== "string") return null;
  try {
    JSON.parse(source);
  } catch {
    return null;
  }
  // A byte order mark is no JSON whitespace: JSON.parse refused it above.
  const start = skipSpace(source, 0);
  if (source[start] !== "{") return null;
  const top = members(source, start);
  const keys = top.map(({ key }) => key).sort();
  if (keys.length !== 2 || keys[0] !== "refs" || keys[1] !== "version") return null;
  const field = (name) => top.find(({ key }) => key === name).raw;
  if (field("version") !== "1" || field("refs")[0] !== "{") return null;
  const targets = new Map();
  for (const { key: token, raw } of members(field("refs"), 0)) {
    if (targets.has(token) || !isSurfaceToken(token) || raw[0] !== '"') return null;
    const match = CORE_TARGET.exec(JSON.parse(raw));
    if (!match || (match[1] && match[1] !== registry)) return null;
    const scenarios = match[3] ? match[3].split(",").map((id) => id.trim()) : [];
    if (new Set(scenarios).size !== scenarios.length) return null;
    targets.set(token, scenarios.length ? `${match[2]}#${scenarios.join(",")}` : match[2]);
  }
  return targets;
}
