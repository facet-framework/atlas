import test from "node:test";
import assert from "node:assert/strict";
import { isSurfaceToken, parseRef, resolveRef } from "../overlay/model.mjs";
import { buildIndex, registryName, surfaceTargets } from "../overlay/index.mjs";
import { effectiveExtensions, recordFacts } from "../overlay/detail.mjs";
import { parse as parseYaml } from "yaml";
import { readFileSync } from "node:fs";
import { esc, factsHTML, legendHTML, popoverHTML } from "../overlay/render.mjs";

// A corpus as facet ui and the scanner deliver it: records as their YAML text.
const record = `schema_version: "0.1"
id: demo/look/switch
lifecycle: active
intent:
  summary: Switch between light and dark.
contract:
  scenarios:
    - id: switch
      statement: |
        Given light mode
        When the reader presses the switch
        Then Atlas is dark
    - id: toggle
      statement: |
        Given dark mode
        When the reader presses the switch
        Then Atlas is light
    - id: remember
      statement: |
        Given a chosen mode
        When the reader reloads
        Then the mode stays
verification:
  unit_tests:
    - id: src/switch.spec.tsx::turns dark
      proves: [switch]
    - id: src/toggle.spec.tsx::turns light
      proves: [toggle]
`;
const corpus = {
  records: { "docs/facets/features/demo/look/switch.yaml": record },
  scan: {
    anchors: {
      "demo/look/switch": [{ path: "src/switch.tsx", line: 4, role: "primary" }],
    },
    surfaces: [
      { path: "src/bar.tsx", line: 9, feature: "demo/look/switch", scenarios: ["switch"] },
    ],
  },
};
const meta = { registry: "" };
const de = JSON.parse(
  readFileSync(new URL("../../frontend/src/i18n/locales/de.json", import.meta.url)),
).ui["browser-overlay"];

test("data-facet-ref follows Core's grammar and nothing else", () => {
  assert.deepEqual(parseRef("demo/look/switch"), {
    registry: "",
    feature: "demo/look/switch",
    scenarios: [],
  });
  assert.deepEqual(parseRef(" web:demo/look/switch#switch,toggle,switch "), {
    registry: "web",
    feature: "demo/look/switch",
    scenarios: ["switch", "toggle"],
  });
  for (const bad of ["", "switch", "demo/look/switch#", "a/b#c#d", "Demo/X", "demo/look/switch#a b", "{expr}"])
    assert.equal(parseRef(bad), null, bad);
});

test("An element resolves to its record, the scenarios it names and the feature's others", () => {
  const index = buildIndex(corpus, meta);
  const named = resolveRef("demo/look/switch#switch", index);
  assert.equal(named.feature.id, "demo/look/switch");
  assert.equal(named.featureLevel, false);
  assert.deepEqual(named.items.map((s) => s.id), ["switch"]);
  assert.deepEqual(named.others.map((s) => s.id), ["toggle", "remember"]);
  // A feature-level reference carries every scenario and leaves none over.
  const feature = resolveRef("demo/look/switch", index);
  assert.equal(feature.featureLevel, true);
  assert.deepEqual(feature.items.map((s) => s.id), ["switch", "toggle", "remember"]);
  assert.deepEqual(feature.others, []);
  const typo = resolveRef("demo/look/switch#swtich", index);
  assert.equal(typo.items[0].unknown, true);
  assert.equal(resolveRef("demo/look/missing", index), null);
  assert.equal(resolveRef("other:demo/look/switch", index), null);
  assert.equal(resolveRef("not a ref", index), null);
});

// Core's example token: fref_ and 16 random bytes as unpadded Base64url.
const TOKEN = "fref_3q2-7w8kQYKJc9tUEdXv7A";

test("An opaque token is fref_ and exactly 16 bytes in canonical unpadded Base64url, as in Core", () => {
  assert.equal(isSurfaceToken(TOKEN), true);
  // Core's rejected spellings: padding, spare bits set, standard Base64, too short.
  for (const bad of [TOKEN + "=", TOKEN.slice(0, -1) + "B", TOKEN.replace("-", "+"), "fref_short"])
    assert.equal(isSurfaceToken(bad), false, bad);
  for (const bad of [TOKEN.slice(5), "FREF_" + TOKEN.slice(5), TOKEN + "A", TOKEN.slice(0, -1), ` ${TOKEN}`, TOKEN.replace("q", "."), null, 7])
    assert.equal(isSurfaceToken(bad), false, String(bad));
  // Every last character, against strict decoding: 16 bytes that encode back
  // to the same text.
  const body = TOKEN.slice(5, -1);
  for (const last of "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_") {
    const encoded = body + last;
    const bytes = Buffer.from(encoded, "base64url");
    const strict = bytes.length === 16 && bytes.toString("base64url") === encoded;
    assert.equal(isSurfaceToken("fref_" + encoded), strict, last);
  }
});

test("An opaque token resolves only through the target named for it, like that reference", () => {
  const index = buildIndex(corpus, meta);
  assert.equal(resolveRef(TOKEN, index), null, "without a target the element is unmapped");
  assert.equal(resolveRef(TOKEN, index, new Map()), null);
  const targets = new Map([[TOKEN, "demo/look/switch#toggle"]]);
  const info = resolveRef(` ${TOKEN} `, index, targets);
  assert.equal(info.feature.id, "demo/look/switch");
  assert.deepEqual(info.items.map((s) => s.id), ["toggle"]);
  assert.equal(info.value, TOKEN, "the attribute as written");
  assert.equal(info.target, "demo/look/switch#toggle");
  // A malformed token is never looked up, whatever a map holds for it.
  const bad = TOKEN.slice(0, -1) + "B";
  assert.equal(resolveRef(bad, index, new Map([[bad, "demo/look/switch"]])), null);
  // A target the index lacks leaves the element unmapped.
  assert.equal(resolveRef(TOKEN, index, new Map([[TOKEN, "demo/look/missing"]])), null);
});

test("The private map is read as Core reads it and is unavailable as a whole when it is not valid", () => {
  const other = "fref_" + "A".repeat(22);
  const map = (refs, registry = "web") => [JSON.stringify({ version: 1, refs }), registry];
  const raw = (source, registry = "web") => [source, registry];
  assert.deepEqual(
    [...surfaceTargets(...map({ [TOKEN]: "web:demo/look/switch#switch,\ttoggle", [other]: "demo/look/switch" }))],
    [
      [TOKEN, "demo/look/switch#switch,toggle"],
      [other, "demo/look/switch"],
    ],
  );
  // What Core's LoadSurfaceMap accepts (true) or rejects (false). The cases
  // mirror Core's registry/surface_map_test.go: TestOpaqueSurfaceTokenCanonicalEncoding
  // (token spellings), TestOpaqueSurfaceLintReportsMappingAvailability (version,
  // duplicate token), TestOpaqueSurfaceLocalLookupKeepsOriginalScanOpaque
  // (registry prefix), TestAddSurfaceRefRejectsInvalidTargetsAndKeepsTheMapping
  // (target grammar, a token as target, a scenario named twice, invalid
  // files), and Core's strict file rules: lower-case keys,
  // each once anywhere, the integer 1, no byte order mark.
  const cases = {
    "empty refs": [true, map({})],
    "spaces and tabs around commas": [true, map({ [TOKEN]: "demo/look/switch#a ,\tb" })],
    "members in any order and spacing": [true, raw(` { "refs" : { "${TOKEN}" : "demo/look/switch" } , "version" : 1 }\n\n`)],
    "escaped characters": [true, raw(`{"version":1,"refs":{"\\u0066ref_3q2-7w8kQYKJc9tUEdXv7A":"demo\\/look\\/switch"}}`)],
    "two segments": [false, map({ [TOKEN]: "a/b" })],
    "padded target": [false, map({ [TOKEN]: " demo/look/switch " })],
    "trailing newline": [false, map({ [TOKEN]: "demo/look/switch\n" })],
    "digit, dot and underscore": [false, map({ [TOKEN]: "9a/b.c/d_e" })],
    "one-character last segment": [false, map({ [TOKEN]: "demo/look/s" })],
    "upper case": [false, map({ [TOKEN]: "Demo/look/switch" })],
    "scenario starting with a digit": [false, map({ [TOKEN]: "demo/look/switch#1x" })],
    "newline after a comma": [false, map({ [TOKEN]: "demo/look/switch#a,\nb" })],
    "brace in a scenario": [false, map({ [TOKEN]: "demo/look/switch#a}" })],
    "registry prefix in a single-registry repository": [false, map({ [TOKEN]: "web:demo/look/switch" }, "")],
    "another registry's prefix": [false, map({ [TOKEN]: "other:demo/look/switch" })],
    "a token as target": [false, map({ [TOKEN]: other })],
    "malformed token key": [false, map({ fref_short: "demo/look/switch" })],
    "token with spare bits": [false, map({ [TOKEN.slice(0, -1) + "B"]: "demo/look/switch" })],
    "duplicate token": [false, raw(`{"version":1,"refs":{"${TOKEN}":"demo/look/switch","${TOKEN}":"demo/look/other"}}`)],
    "duplicate token through an escape": [false, raw(`{"version":1,"refs":{"\\u0066ref_3q2-7w8kQYKJc9tUEdXv7A":"demo/look/switch","${TOKEN}":"demo/look/switch"}}`)],
    "repeated refs object": [false, raw(`{"version":1,"refs":{},"refs":{}}`)],
    "version 1.0": [false, raw(`{"version":1.0,"refs":{}}`)],
    "version 1e0": [false, raw(`{"version":1e0,"refs":{}}`)],
    "version as string": [false, raw(`{"version":"1","refs":{}}`)],
    "version 2": [false, raw(`{"version":2,"refs":{}}`)],
    "-0": [false, raw(`{"version":-0,"refs":{}}`)],
    "repeated version": [false, raw(`{"version":1,"version":1,"refs":{}}`)],
    "version null": [false, raw(`{"version":null,"refs":{}}`)],
    "Version in another case": [false, raw(`{"Version":1,"refs":{}}`)],
    "REFS in another case": [false, raw(`{"version":1,"REFS":{}}`)],
    "repeated scenario": [false, map({ [TOKEN]: "demo/look/switch#a,a" })],
    "repeated scenario around a tab": [false, map({ [TOKEN]: "demo/look/switch#a,\ta" })],
    "no version": [false, raw(`{"refs":{}}`)],
    "no refs": [false, raw(`{"version":1}`)],
    "refs null": [false, raw(`{"version":1,"refs":null}`)],
    "refs as a list": [false, raw(`{"version":1,"refs":[]}`)],
    "unknown field": [false, raw(`{"version":1,"refs":{},"note":1}`)],
    "target null": [false, raw(`{"version":1,"refs":{"${TOKEN}":null}}`)],
    "target number": [false, raw(`{"version":1,"refs":{"${TOKEN}":1}}`)],
    "byte order mark": [false, raw(`\uFEFF{"version":1,"refs":{}}`)],
    "a second value": [false, raw(`{"version":1,"refs":{}} {}`)],
    "top-level null": [false, raw("null")],
    "top-level list": [false, raw("[]")],
    "not JSON": [false, raw("{")],
  };
  for (const [name, [accepted, args]] of Object.entries(cases))
    assert.equal(surfaceTargets(...args) !== null, accepted, name);
});

test("The index carries records and scenarios, never the corpus or anything about tests", () => {
  const index = buildIndex(corpus, meta);
  const text = JSON.stringify(index);
  assert.ok(!text.includes("schema_version"), "no record YAML");
  assert.ok(!("records" in index) && !("scan" in index));
  assert.doesNotMatch(text, /spec\.tsx|proves|unit_tests|verification/);
  const feature = index.features["demo/look/switch"];
  assert.deepEqual(feature.anchor, { path: "src/switch.tsx", line: 4 });
  assert.deepEqual(Object.keys(feature.scenarios[0]), ["id", "statement"]);
  assert.match(feature.scenarios[0].statement, /^Given light mode/);
  assert.equal(index.meta.surfaces, 1);
});

test("An anchor line that is not a number never reaches the markup", () => {
  const hostile = structuredClone(corpus);
  hostile.scan.anchors["demo/look/switch"][0].line = '4"><img src=x onerror=alert(1)>';
  const index = buildIndex(hostile, meta);
  assert.deepEqual(index.features["demo/look/switch"].anchor, { path: "src/switch.tsx", line: 0 });
  assert.doesNotMatch(JSON.stringify(index), /onerror/);
});

test("The popover explains the element without any test information", () => {
  const index = buildIndex(corpus, meta);
  const info = resolveRef("demo/look/switch#switch,toggle", index);
  const html = popoverHTML(info, { language: "en", links: {} });
  assert.match(html, /<div class="fx-pop__name">switch<\/div>/);
  assert.match(html, /Switch between light and dark\./);
  assert.match(html, /Scenarios on this element <span>2<\/span>/);
  assert.match(html, /<span class="k w">When<\/span> the reader presses the switch/);
  assert.match(html, /matched by <code>data-facet-ref<\/code>/);
  assert.match(html, /<code>src\/switch\.tsx:4<\/code>/);
  for (const word of [/passed/i, /failed/i, /proved/i, /spec\.tsx/, /not measured/i, /no test/i])
    assert.doesNotMatch(html, word);
  // Hovering shows three scenarios at most; the pinned panel all of them,
  // each with its full steps, and the feature's other scenarios.
  const all = resolveRef("demo/look/switch", index);
  assert.equal(popoverHTML(all, { language: "en" }).match(/class="fx-scn"/g).length, 3);
  const pinned = popoverHTML(info, { pinned: true, language: "en" });
  assert.equal(pinned.match(/class="fx-scn" data-open/g).length, 2);
  assert.match(pinned, /Other scenarios of this feature <span>1<\/span>/);
  assert.match(pinned, /class="t-b-steps__row t-b-steps__row--then"><dt>Then<\/dt><dd>Atlas is dark/);
  // The German popover carries the German catalogue's wording.
  const german = popoverHTML(info, { language: "de", links: {} });
  assert.ok(german.includes(esc(de["render-scenarios-element"])));
  assert.ok(!german.includes("Scenarios on this element"));
});

test("The legend counts marked and unmapped elements and offers both as filters", () => {
  const legend = legendHTML({ mark: 3, none: 4 }, { filter: null, language: "en" });
  assert.match(legend, /data-filter="mark"[\s\S]*?<span class="n">3<\/span>/);
  assert.match(legend, /data-filter="none"[\s\S]*?<span class="n">4<\/span>/);
  assert.equal(legend.match(/data-filter="[a-z]+"/g).length, 2);
  const filtered = legendHTML({ mark: 3, none: 4 }, { filter: "none", language: "de" });
  assert.match(filtered, /aria-pressed="true" data-filter="none"/);
  assert.ok(filtered.includes(esc(de["render-show-all"])));
});

test("Knowledge counts every slot the record declares, as Atlas's record page does", () => {
  const custom = `${record}knowledge:
  discoverability:
    question: Where does the reader find the switch?
    answer: In the top bar.
  common_pitfalls: null
  team_notes:
    question: Anything the team should know?
    answer: ""
`;
  const facts = recordFacts({ ...corpus, records: { "a.yaml": custom } }, "demo/look/switch");
  assert.deepEqual(
    facts.find((fact) => fact.kind === "knowledge"),
    { kind: "knowledge", count: 1, total: 3 },
  );
});

test("The pinned panel counts knowledge kept in a record extension", () => {
  const extension = `schema_version: "0.1"
extends: demo/look/switch
knowledge:
  discoverability:
    question: Where does the reader find the switch?
    answer: In the top bar.
  common_pitfalls:
    question: What goes wrong?
`;
  const facts = recordFacts(
    {
      ...corpus,
      facetrc: "extensions:\n  knowledge: [knowledge]\n",
      records: { "a.yaml": record },
      recordExtensions: { "a.yaml": { knowledge: extension } },
    },
    "demo/look/switch",
  );
  assert.deepEqual(
    facts.find((fact) => fact.kind === "knowledge"),
    { kind: "knowledge", count: 1, total: 2 },
  );
  // A field the configuration does not assign to the extension is ignored.
  const unassigned = recordFacts(
    {
      ...corpus,
      facetrc: "extensions:\n  knowledge: [lifecycle]\n",
      records: { "a.yaml": record },
      recordExtensions: { "a.yaml": { knowledge: extension } },
    },
    "demo/look/switch",
  );
  assert.equal(
    unassigned.find((fact) => fact.kind === "knowledge"),
    undefined,
  );
});

test("The pinned panel shows the record's facts as counts and leaves out what it lacks", () => {
  const rich = `${record}knowledge:
  discoverability:
    question: Where does the reader find the switch?
    answer: In the top bar.
  not_for:
    question: When is the switch the wrong tool?
    not_applicable:
      reason: Always fine.
      confirmed_by: facet
  common_pitfalls:
    question: What goes wrong?
contract_extra: ignored
lineage:
  owner:
    team: look
  depends_on: [demo/look/palette]
  related_policies: [policy/demo/contrast]
`.replace("contract_extra: ignored\n", "");
  const policy = `schema_version: "0.1"
id: policy/demo/tone
intent:
  summary: Every surface follows the tone.
scope:
  governs_domains: [demo]
`;
  const facts = recordFacts(
    {
      ...corpus,
      records: { "a.yaml": rich, "p.yaml": policy },
      scan: {
        ...corpus.scan,
        anchors: {
          "demo/look/switch": [
            { path: "src/switch.tsx", line: 4, role: "primary" },
            { path: "src/switch.tsx", line: 9, role: "related" },
            { path: "src/bar.tsx", line: 2, role: "related" },
          ],
        },
      },
    },
    "demo/look/switch",
  );
  assert.deepEqual(facts, [
    { kind: "lifecycle", value: "active" },
    { kind: "owner", value: "look" },
    // Three slots declared, one answered: the count Atlas's record page shows.
    { kind: "knowledge", count: 1, total: 3 },
    { kind: "scenarios", count: 3 },
    { kind: "files", count: 2 },
    { kind: "surfaces", count: 1 },
    { kind: "related", count: 1 },
    // One named in the lineage, one whose scope governs the domain.
    { kind: "policies", count: 2 },
  ]);
  assert.equal(recordFacts(corpus, "demo/look/missing"), null);
  const html = factsHTML(facts, "en");
  assert.match(html, /1\/3 answered/);
  assert.equal(html.match(/<i data-on><\/i>/g).length, 1);
  assert.match(html, /2 files in code/);
  assert.match(html, /title="Knowledge questions the owner answered"/);
  assert.doesNotMatch(html, /test/i);
  const german = factsHTML(facts, "de");
  assert.ok(german.includes(de["render-count-total-answered"].replace("{{count}}", "1").replace("{{total}}", "3")));
  assert.equal(factsHTML([], "en"), "");
  // In the pinned panel a fact with a section on the record page opens it;
  // lifecycle and owner have none and stay plain text.
  const linked = factsHTML([{ kind: "lifecycle", value: "active" }, ...facts.slice(1)], "en", { linked: true });
  assert.deepEqual(
    [...linked.matchAll(/data-fact="(\w+)"><button type="button" class="fx-fact__go" data-section="(\w+)"/g)].map((m) => m[1] + ">" + m[2]),
    ["knowledge>knowledge", "scenarios>promises", "files>code", "surfaces>code", "related>relations", "policies>rules"],
  );
  assert.match(linked, /<li class="fx-fact" data-fact="lifecycle" title="Lifecycle">/);
  assert.doesNotMatch(html, /data-section/, "the hover popover's facts are not links");
});

test("Markup from a record is escaped", () => {
  const hostile = record.replace("Switch between light and dark.", '"<img src=x onerror=alert(1)>"');
  const index = buildIndex({ ...corpus, records: { "docs/facets/features/demo/look/switch.yaml": hostile } }, meta);
  const html = popoverHTML(resolveRef("demo/look/switch#switch", index), { language: "en" });
  assert.ok(!html.includes("<img"));
  assert.match(html, /&lt;img/);
  const facts = factsHTML([{ kind: "owner", value: "<b>x</b>" }, { kind: "made-up", count: 1 }], "en");
  assert.ok(!facts.includes("<b>x</b>"));
  assert.doesNotMatch(facts, /made-up/);
});

test("Records are found by the id they declare, and the registry by .facetrc", () => {
  const index = buildIndex(
    {
      ...corpus,
      records: {
        "docs/facets/features/demo/look/switch.yaml": record,
        "docs/facets/features/copy.yaml": record.replace("Switch between", "A copy of"),
        "docs/facets/features/bad.yaml": "id: [",
      },
    },
    meta,
  );
  assert.deepEqual(Object.keys(index.features), ["demo/look/switch"]);
  assert.equal(index.features["demo/look/switch"].summary, "Switch between light and dark.");
  assert.equal(registryName({ facetrc: 'schema_version: "0.1"\nname: web\n' }), "");
  assert.equal(registryName({ facetrc: "registries:\n  web: {records: a}\n  api: {records: b}\n" }), "api");
  assert.equal(registryName({ facetrc: "registries:\n  web: {records: a}\n  api: {records: b}\n" }, "web"), "web");
  assert.equal(registryName({ facetrc: "name: web\n" }, "web"), "");
  assert.equal(registryName({ facetrc: "records: docs/facets\n" }), "");
  assert.equal(registryName({}), "");
});

// A combined workspace corpus as facet ui serves it without --registry:
// records keyed <product>/<file>, a .facetrc without registries and the
// products as their own field. "api" calls its registry "billing" in its own
// source; "web" and "admin" both call theirs "ui".
const invoice = `schema_version: "0.1"
id: billing/invoices/export
lifecycle: active
intent:
  summary: Export invoices.
contract:
  scenarios:
    - id: export-as-csv
      statement: |
        Given invoices
        When the reader exports them
        Then a CSV file is written
`;
const users = record.replace("id: demo/look/switch", "id: admin/users/list");
const workspaceCorpus = (products) => ({
  facetrc: "schema_version: '0.1'\n",
  records: {
    "web/docs/facets/features/demo/look/switch.yaml": record,
    "api/docs/facets/features/billing/invoices/export.yaml": invoice,
    "admin/docs/facets/features/admin/users/list.yaml": users,
  },
  scan: { anchors: {} },
  workspace: { products },
});
const products = [
  { name: "admin", registry: "ui", records: ["admin/users/list"] },
  { name: "api", registry: "billing", records: ["billing/invoices/export"] },
  { name: "web", registry: "ui", records: ["demo/look/switch"] },
];
const INVOICE = "billing/invoices/export#export-as-csv";

test("A combined workspace's index names each record's product and the prefixes that name exactly one", () => {
  const index = buildIndex(workspaceCorpus(products), meta);
  assert.equal(index.meta.registry, "");
  assert.deepEqual(index.meta.workspace, {
    prefixes: { admin: "admin", api: "api", billing: "api", web: "web" },
  });
  assert.equal(index.features["billing/invoices/export"].product, "api");
  assert.equal(index.features["demo/look/switch"].product, "web");
  // The index stays an index: no records, no products list.
  assert.ok(!JSON.stringify(index).includes("records"));
  // Any other corpus carries neither.
  const single = buildIndex(corpus, meta);
  assert.equal(single.meta.workspace, undefined);
  assert.equal(single.features["demo/look/switch"].product, undefined);
  assert.equal(buildIndex({ ...corpus, workspace: { products: [] } }, meta).meta.workspace, undefined);
});

test("In a combined workspace a reference's prefix is optional and names the record's product", () => {
  const index = buildIndex(workspaceCorpus(products), meta);
  const accepts = (ref) => resolveRef(ref, index)?.feature.id ?? null;
  // No prefix: record ids are unique across the workspace.
  assert.equal(accepts(INVOICE), "billing/invoices/export");
  assert.equal(accepts("demo/look/switch"), "demo/look/switch");
  // The product name from workspace:.
  assert.equal(accepts(`api:${INVOICE}`), "billing/invoices/export");
  assert.equal(accepts("web:demo/look/switch#switch"), "demo/look/switch");
  // The local registry name the product's own source uses.
  assert.equal(accepts(`billing:${INVOICE}`), "billing/invoices/export");
  // Another product's record.
  assert.equal(accepts(`web:${INVOICE}`), null);
  assert.equal(accepts("api:demo/look/switch"), null);
  // A prefix that names no product.
  assert.equal(accepts(`shop:${INVOICE}`), null);
  // A local registry name two products use names neither.
  assert.equal(accepts("ui:demo/look/switch"), null);
  assert.equal(accepts("ui:admin/users/list"), null);
  // A product name another product also uses as its local registry name.
  const clash = buildIndex(
    workspaceCorpus([products[0], products[1], { name: "web", registry: "api", records: ["demo/look/switch"] }]),
    meta,
  );
  assert.equal(resolveRef(`api:${INVOICE}`, clash), null);
  assert.equal(resolveRef(INVOICE, clash).feature.id, "billing/invoices/export");
  // A record no product claims resolves only without a prefix.
  const unclaimed = buildIndex(workspaceCorpus(products.slice(1)), meta);
  assert.equal(resolveRef("admin/users/list", unclaimed).feature.id, "admin/users/list");
  assert.equal(resolveRef("admin:admin/users/list", unclaimed), null);
});

test("The panel reads the extension configuration as every Atlas reader does", () => {
  const cases = JSON.parse(
    readFileSync(new URL("../../backend/recordext/testdata/config-cases.json", import.meta.url), "utf8"),
  );
  for (const c of cases)
    assert.deepEqual(effectiveExtensions(parseYaml(c.facetrc) ?? {}, c.registry), c.want, c.name);
});

test("The panel takes a workspace product's configuration by its longest matching name", () => {
  const extension = 'extends: demo/look/switch\nknowledge:\n  discoverability:\n    question: Where?\n    answer: Here.\n';
  const path = "web/admin/a.yaml";
  const facts = recordFacts(
    {
      ...corpus,
      records: { [path]: record },
      recordExtensions: { [path]: { knowledge: extension } },
      workspace: {
        products: [
          { name: "web", extensions: {} },
          { name: "web/admin", extensions: { knowledge: ["knowledge"] } },
        ],
      },
    },
    "demo/look/switch",
  );
  assert.deepEqual(
    facts.find((fact) => fact.kind === "knowledge"),
    { kind: "knowledge", count: 1, total: 1 },
  );
});
