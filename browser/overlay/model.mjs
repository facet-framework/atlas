// The overlay's data model: which record an element refers to and which of
// its scenarios the element carries. Pure functions, shared by the background,
// the content script and the pinned panel.
// @facet: workspace/hosting/inspect-overlay
// @facet-role: primary

const ID = /^[a-z0-9][a-z0-9._-]*(\/[a-z0-9][a-z0-9._-]*)+$/;
const SCENARIO = /^[a-z0-9][a-z0-9._-]*$/;
const TOKEN_PREFIX = "fref_";
const BASE64URL = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/**
 * Whether a `data-facet-ref` value is an opaque surface token as Core defines
 * it: `fref_` and 128 random bits as canonical unpadded Base64url. 22
 * characters carry 132 bits, so the last one's four spare bits must be zero;
 * otherwise several spellings would decode to the same 16 bytes.
 */
export function isSurfaceToken(value) {
  if (typeof value !== "string" || !value.startsWith(TOKEN_PREFIX)) return false;
  const encoded = value.slice(TOKEN_PREFIX.length);
  if (encoded.length !== 22) return false;
  for (const char of encoded) if (BASE64URL.indexOf(char) < 0) return false;
  return (BASE64URL.indexOf(encoded[21]) & 0b1111) === 0;
}

/**
 * Parses one `data-facet-ref` value with Core's grammar
 * `[registry:]feature-id[#scenario-id[,scenario-id…]]`. Returns null for a
 * value that does not follow it; the overlay never guesses.
 */
export function parseRef(value) {
  if (typeof value !== "string") return null;
  const text = value.trim();
  const colon = text.indexOf(":");
  const hash = text.indexOf("#");
  const registry =
    colon > 0 && (hash < 0 || colon < hash) ? text.slice(0, colon) : "";
  const rest = registry ? text.slice(colon + 1) : text;
  const [feature, scenarioList, extra] = rest.split("#");
  if (extra !== undefined || !ID.test(feature)) return null;
  if (registry && !SCENARIO.test(registry)) return null;
  const scenarios =
    scenarioList === undefined
      ? []
      : scenarioList.split(",").map((item) => item.trim());
  if (scenarioList !== undefined && !scenarios.every((s) => SCENARIO.test(s)))
    return null;
  return { registry, feature, scenarios: [...new Set(scenarios)] };
}

/**
 * Resolves an element's `data-facet-ref` against the index: the record, the
 * scenarios the element names (all of them for a feature-level ref) and the
 * feature's other scenarios. An opaque token resolves through the targets the
 * background looked up for this page (`opaque`: token → readable reference)
 * and then like that reference. `null` when the value is malformed, names
 * another registry, a record the index does not have or a token without a
 * target: that element is unmapped.
 *
 * In a combined workspace (`index.meta.workspace`) the prefix is optional. A
 * prefix must name exactly one product, by its product name or its local
 * registry name, and the record must belong to that product; an unknown or
 * ambiguous prefix names none.
 */
export function resolveRef(value, index, opaque) {
  if (typeof value !== "string") return null;
  const text = value.trim();
  // The readable reference the element stands for; the attribute as written
  // stays `value`.
  const target = isSurfaceToken(text) ? (opaque?.get(text) ?? "") : text;
  const ref = parseRef(target);
  if (!ref) return null;
  const feature = index.features[ref.feature];
  if (!feature) return null;
  if (ref.registry && !prefixNames(ref.registry, feature, index.meta)) return null;
  const featureLevel = ref.scenarios.length === 0;
  const ids = featureLevel
    ? feature.scenarios.map((s) => s.id)
    : ref.scenarios;
  const items = ids.map(
    (id) =>
      feature.scenarios.find((s) => s.id === id) ?? {
        id,
        statement: "",
        unknown: true,
      },
  );
  const others = featureLevel
    ? []
    : feature.scenarios.filter((s) => !ids.includes(s.id));
  return { value: text, target, feature, featureLevel, items, others };
}

// Whether a reference's prefix names the registry `feature` lives in: the
// selected registry, or in a combined workspace the record's own product.
function prefixNames(prefix, feature, meta) {
  const prefixes = meta.workspace?.prefixes;
  if (!prefixes) return prefix === (meta.registry || "");
  return Object.hasOwn(prefixes, prefix) && prefixes[prefix] === feature.product;
}
