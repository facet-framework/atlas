/** A source file's place: the records anchored in it, the tests that raise the
 * alarm and what depends on it further along, reached from the palette, the
 * anchors table and the record's source view. */

import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import i18n from "@/i18n";
import german from "@/i18n/locales/de.json";
import type { AtlasModel, RepoScan } from "@/model";
import { loadCorpus } from "@/model/corpus";
import Atlas, { placeOf } from "./Atlas";
import { fileImpact, impactFiles, testFileOf } from "./derive-file-impact";
import { resolvePick } from "./palette";
import { href, parse } from "./route";

const FILE = "src/cart/shared.ts";

/** One record's YAML: its scenarios, the tests naming them, what it depends on
 * and its lifecycle. */
function yaml(
  id: string,
  scenarios: string[],
  tests: { id: string; proves: string[] }[],
  dependsOn: string[] = [],
  lifecycle = "active",
) {
  return [
    `schema_version: "0.1"`,
    `id: ${id}`,
    `lifecycle: ${lifecycle}`,
    `intent:`,
    `  summary: ${id} does its part.`,
    `contract:`,
    scenarios.length ? `  scenarios:` : `  scenarios: []`,
    ...scenarios.flatMap((s) => [
      `    - id: ${s}`,
      `      statement: |`,
      `        Given a cart`,
      `        When ${s} happens`,
      `        Then the cart shows it`,
    ]),
    ...(tests.length
      ? [
          `verification:`,
          `  unit_tests:`,
          ...tests.flatMap((t) => [
            `    - id: ${t.id}`,
            `      proves:`,
            ...t.proves.map((p) => `        - ${p}`),
          ]),
        ]
      : []),
    `lineage:`,
    `  owner:`,
    `    team: shop`,
    ...(dependsOn.length ? [`  depends_on:`, ...dependsOn.map((d) => `    - ${d}`)] : []),
  ].join("\n");
}

/** Two features anchored in FILE (add-item, remove-item, the second needing the
 * first) beside records anchored there that do not count (a policy, an
 * assumption, a feature replaced through `superseded_by` only, a retired
 * feature and one in the graveyard), a chain total ← send hanging on
 * add-item, a deprecated and a superseded dependent of add-item, and pdf
 * beside it all. The policy alone is anchored in POLICY_ONLY. */
const RECORDS: Record<string, string> = {
  "policy/cart/limits": yaml("policy/cart/limits", ["caps-the-cart"], []),
  "assumption/cart/stock-feed": yaml("assumption/cart/stock-feed", ["feed-is-fresh"], []),
  "shop/cart/old-coupon":
    yaml("shop/cart/old-coupon", ["applies-a-coupon"], []) +
    "\n  superseded_by: shop/cart/add-item",
  "shop/cart/wishlist": yaml("shop/cart/wishlist", ["keeps-a-wish"], [], [], "retired"),
  "shop/cart/gift-wrap": yaml("shop/cart/gift-wrap", ["wraps-a-gift"], []),
  "billing/invoice/legacy-export": yaml(
    "billing/invoice/legacy-export",
    ["exports-csv"],
    [],
    ["shop/cart/add-item"],
    "deprecated",
  ),
  "billing/invoice/old-total": yaml(
    "billing/invoice/old-total",
    ["sums-the-old-way"],
    [],
    ["shop/cart/add-item"],
    "superseded",
  ),
  "shop/cart/add-item": yaml(
    "shop/cart/add-item",
    ["adds-an-item", "rejects-a-sold-out-item"],
    [{ id: "src/cart/add.spec.ts::adds an item to the cart", proves: ["adds-an-item"] }],
  ),
  "shop/cart/remove-item": yaml(
    "shop/cart/remove-item",
    ["removes-an-item"],
    [
      { id: "src/cart/add.spec.ts::removes what was added", proves: ["removes-an-item"] },
      { id: "src/cart/remove.spec.ts::removes an item", proves: ["removes-an-item"] },
    ],
    ["shop/cart/add-item"],
  ),
  "billing/invoice/total": yaml(
    "billing/invoice/total",
    ["sums-the-cart"],
    [],
    ["shop/cart/add-item"],
  ),
  "billing/invoice/send": yaml(
    "billing/invoice/send",
    ["mails-the-invoice"],
    [],
    ["billing/invoice/total"],
  ),
  "billing/invoice/pdf": yaml("billing/invoice/pdf", ["renders-a-pdf"], []),
};

/** Records stored outside the features folder. */
const GRAVEYARD = "docs/facets/graveyard/shop/cart/gift-wrap.yaml";
const POLICY_ONLY = "src/cart/limits.ts";

const SCAN: RepoScan = {
  orphanAnchors: [{ id: "missing/cart/feature", path: "src/cart/orphan.ts", line: 4 }],
  anchors: {
    "shop/cart/add-item": [
      { path: FILE, line: 3, role: "primary" },
      { path: FILE, line: 12, role: "related" },
    ],
    "shop/cart/remove-item": [{ path: FILE, line: 20, role: "primary" }],
    "policy/cart/limits": [
      { path: FILE, line: 30, role: "config" },
      { path: POLICY_ONLY, line: 2, role: "config" },
    ],
    "assumption/cart/stock-feed": [{ path: FILE, line: 40, role: "related" }],
    "shop/cart/old-coupon": [{ path: FILE, line: 50, role: "primary" }],
    "shop/cart/wishlist": [{ path: FILE, line: 60, role: "primary" }],
    "shop/cart/gift-wrap": [{ path: FILE, line: 70, role: "primary" }],
    "billing/invoice/total": [{ path: "src/billing/total.ts", line: 1, role: "primary" }],
    "billing/invoice/send": [{ path: "src/billing/send.ts", line: 1, role: "primary" }],
    "billing/invoice/pdf": [{ path: "src/billing/pdf.ts", line: 1, role: "primary" }],
  },
};

function corpus(records: Record<string, string>, scan: RepoScan): AtlasModel {
  const pathOf = (id: string) =>
    id === "shop/cart/gift-wrap" ? GRAVEYARD : `docs/facets/features/${id}.yaml`;
  return loadCorpus({
    facetrc: "records: docs/facets\n",
    index: ["records:", ...Object.keys(records).map((id) => `  - ${pathOf(id)}`)].join("\n"),
    records: Object.fromEntries(Object.entries(records).map(([id, t]) => [pathOf(id), t])),
    scan,
  });
}

const model = corpus(RECORDS, SCAN);

/** Zero counts: solo.ts carries a fully tested feature and a planned one
 * without scenarios, and nothing depends on either; empty.ts carries only
 * the second, so no test names anything there. */
const zero = corpus(
  {
    "solo/x/all-tested": yaml(
      "solo/x/all-tested",
      ["works"],
      [{ id: "src/solo.spec.ts::works", proves: ["works"] }],
    ),
    "solo/x/empty": yaml("solo/x/empty", [], [], [], "planned"),
  },
  {
    anchors: {
      "solo/x/all-tested": [{ path: "src/solo.ts", line: 1, role: "primary" }],
      "solo/x/empty": [
        { path: "src/solo.ts", line: 9, role: "related" },
        { path: "src/empty.ts", line: 1, role: "primary" },
      ],
    },
  },
);
const where = () => window.location.pathname;

function mount(path: string, m: AtlasModel = model) {
  window.history.replaceState(null, "", path);
  return render(<Atlas model={m} readers={null} />);
}

/** Serve one source file to the record's source view. */
function serveSource(path: string, id: string) {
  // jsdom has no fetch of its own; a stand-in lets jest spy on it and restore it.
  if (typeof window.fetch !== "function")
    window.fetch = (() => Promise.reject(new Error("no host"))) as typeof fetch;
  jest.spyOn(window, "fetch").mockImplementation(
    async () =>
      ({
        ok: true,
        status: 200,
        json: async () => ({
          state: "ok",
          path,
          text: "export const a = 1;\n",
          anchors: [{ line: 1, id, role: "primary" }],
        }),
      }) as Response,
  );
  Element.prototype.scrollIntoView = jest.fn();
}

beforeEach(() => {
  window.localStorage.clear();
  window.scrollTo = jest.fn();
});
afterEach(async () => {
  await act(async () => {
    await i18n.changeLanguage("en");
  });
  jest.restoreAllMocks();
});

describe("the fixture establishes its premises", () => {
  it("anchors two features and five records that do not count in the file and declares the chain add-item ← total ← send", () => {
    expect(model.recs.map((r) => r.id).sort()).toEqual(Object.keys(RECORDS).sort());
    const inFile = [...new Set(model.anchorPairs.filter((a) => a.path === FILE).map((a) => a.id))];
    expect(inFile.sort()).toEqual([
      "assumption/cart/stock-feed",
      "policy/cart/limits",
      "shop/cart/add-item",
      "shop/cart/gift-wrap",
      "shop/cart/old-coupon",
      "shop/cart/remove-item",
      "shop/cart/wishlist",
    ]);
    expect(model.byId["policy/cart/limits"].kind).toBe("policy");
    expect(model.byId["assumption/cart/stock-feed"].kind).toBe("assumption");
    // Replaced through superseded_by alone: its lifecycle still says active.
    expect(model.byId["shop/cart/old-coupon"]).toMatchObject({
      kind: "feature",
      lifecycle: "active",
      supersededBy: "shop/cart/add-item",
    });
    expect(model.byId["shop/cart/wishlist"]).toMatchObject({
      kind: "feature",
      lifecycle: "retired",
    });
    expect(model.byId["shop/cart/gift-wrap"]).toMatchObject({
      kind: "feature",
      lifecycle: "active",
      path: GRAVEYARD,
    });
    expect(model.anchorPairs.filter((a) => a.path === POLICY_ONLY).map((a) => a.id)).toEqual([
      "policy/cart/limits",
    ]);
    expect(model.byId["billing/invoice/legacy-export"].lifecycle).toBe("deprecated");
    expect(model.byId["billing/invoice/old-total"].lifecycle).toBe("superseded");
    expect(model.byId["billing/invoice/old-total"].dependsOn).toEqual(["shop/cart/add-item"]);
    expect(model.byId["billing/invoice/total"].dependsOn).toEqual(["shop/cart/add-item"]);
    expect(model.byId["billing/invoice/send"].dependsOn).toEqual(["billing/invoice/total"]);
    // The anchored remove-item depends on add-item too: a direct record on the chain.
    expect(model.byId["shop/cart/remove-item"].dependsOn).toEqual(["shop/cart/add-item"]);
    expect(model.byId["shop/cart/add-item"].scenarios.map((s) => s.tests.length)).toEqual([1, 0]);
  });

  it("has a file whose features are all tested with no dependents, and one with no scenario", () => {
    expect(zero.byId["solo/x/all-tested"].scenarios.map((s) => s.tests.length)).toEqual([1]);
    expect(zero.byId["solo/x/empty"].scenarios).toHaveLength(0);
    expect(zero.byId["solo/x/empty"].lifecycle).toBe("planned");
    expect(zero.edges).toEqual([]);
  });
});

describe("what a file carries", () => {
  it("counts the anchored features, their scenarios and those no test names, never a policy", () => {
    const impact = fileImpact(model, FILE);
    expect(impact.direct.map((d) => [d.id, d.scenarios, d.untested])).toEqual([
      ["shop/cart/add-item", 2, 1],
      ["shop/cart/remove-item", 1, 0],
    ]);
    expect(impact.scenarios).toBe(3);
    expect(impact.untested).toBe(1);
  });

  it("counts no assumption, superseded, retired or graveyard record, and names them as not counted", () => {
    const impact = fileImpact(model, FILE);
    expect(impact.direct.map((d) => d.id)).toEqual(["shop/cart/add-item", "shop/cart/remove-item"]);
    expect(impact.uncounted).toEqual([
      "assumption/cart/stock-feed",
      "policy/cart/limits",
      "shop/cart/gift-wrap",
      "shop/cart/old-coupon",
      "shop/cart/wishlist",
    ]);
    expect(impact.scenarios).toBe(3);
    expect(impactFiles(model).find((f) => f.path === FILE)?.features).toBe(2);
    expect(impactFiles(model).map((f) => f.path)).not.toContain(POLICY_ONLY);
  });

  it("follows depends_on transitively and leaves the anchored records out", () => {
    const impact = fileImpact(model, FILE);
    expect(impact.indirect.map((r) => [r.id, r.via, r.lifecycle])).toEqual([
      ["billing/invoice/legacy-export", "shop/cart/add-item", "deprecated"],
      ["billing/invoice/total", "shop/cart/add-item", undefined],
      ["billing/invoice/send", "billing/invoice/total", undefined],
    ]);
    const ids = impact.indirect.map((r) => r.id);
    expect(ids).not.toContain("shop/cart/remove-item");
    expect(ids).not.toContain("billing/invoice/pdf");
    // A superseded record is out of service: it counts nowhere.
    expect(ids).not.toContain("billing/invoice/old-total");
  });

  it("names each test file of the anchored records' verification once, with its tests", () => {
    expect(fileImpact(model, FILE).alarms).toEqual([
      { file: "src/cart/add.spec.ts", tests: 2 },
      { file: "src/cart/remove.spec.ts", tests: 1 },
    ]);
    expect(testFileOf("a/b.spec.ts::does a thing")).toBe("a/b.spec.ts");
    expect(testFileOf("a/b_test.go")).toBe("a/b_test.go");
  });

  it("stops at a cycle and counts nothing for a file without anchors", () => {
    const cyclic = loadCorpus({
      facetrc: "records: docs/facets\n",
      index:
        "records:\n  - docs/facets/features/a/b/one.yaml\n  - docs/facets/features/a/b/two.yaml",
      records: {
        "docs/facets/features/a/b/one.yaml": yaml("a/b/one", ["x"], [], ["a/b/two"]),
        "docs/facets/features/a/b/two.yaml": yaml("a/b/two", ["y"], [], ["a/b/one"]),
      },
      scan: { anchors: { "a/b/one": [{ path: "one.ts", line: 1, role: "primary" }] } },
    });
    expect(fileImpact(cyclic, "one.ts").indirect.map((r) => r.id)).toEqual(["a/b/two"]);
    expect(fileImpact(model, "src/nowhere.ts")).toMatchObject({
      direct: [],
      indirect: [],
      scenarios: 0,
      alarms: [],
    });
  });

  it("lists every file that carries a counted feature, with how many", () => {
    expect(impactFiles(model).find((f) => f.path === FILE)).toEqual({ path: FILE, features: 2 });
  });
});

describe("the file's place", () => {
  it("has an address under the files kind that keeps the path's slashes", () => {
    const route = { area: "contents" as const, kind: "files", file: FILE };
    expect(href(route)).toBe(`/contents/files/${FILE}`);
    expect(parse(href(route))).toEqual(route);
    expect(parse("/contents/files")).toEqual({ area: "contents", kind: "files" });
  });

  it("keeps a path with a space, a hash and a percent sign through its address", () => {
    const route = { area: "contents" as const, kind: "files", file: "src/a b/#x%.ts" };
    expect(href(route)).toBe("/contents/files/src/a%20b/%23x%25.ts");
    expect(parse(href(route))).toEqual(route);
  });

  it("names the file's place in the history by its file name, under its directory", () => {
    const at = 1;
    expect(placeOf(parse(`/contents/files/${FILE}`), `/contents/files/${FILE}`, at)).toEqual({
      path: `/contents/files/${FILE}`,
      label: "shared.ts",
      kind: "content",
      sub: "src/cart",
      at,
    });
    expect(placeOf(parse("/contents/files/README.md"), "/contents/files/README.md", at)).toEqual({
      path: "/contents/files/README.md",
      label: "README.md",
      kind: "content",
      sub: undefined,
      at,
    });
  });

  it("says what the file carries in its headline and answers in a sentence beside it", () => {
    mount(`/contents/files/${FILE}`);
    expect(screen.getByTestId("file-impact-headline")).toHaveTextContent(
      "shared.ts carries 2 features and 3 scenarios, 3 more depend on it indirectly",
    );
    expect(screen.getByTestId("file-impact-sentence")).toHaveTextContent(
      "Deleting here affects 2 features with 3 scenarios. 1 scenario is not covered by a test. " +
        "2 test files raise the alarm. 3 features depend on it indirectly.",
    );
  });

  it("leaves out every clause whose count is zero", () => {
    mount("/contents/files/src/solo.ts", zero);
    expect(screen.getByTestId("file-impact-headline").textContent).toBe(
      "solo.ts carries 2 features and 1 scenario",
    );
    expect(screen.getByTestId("file-impact-sentence").textContent).toBe(
      "Deleting here affects 2 features with 1 scenario. 1 test file raises the alarm.",
    );
    const rows = within(screen.getByRole("list", { name: "Features in this file" }));
    expect(rows.getAllByRole("listitem").map((r) => r.textContent)).toEqual([
      "all-tested1 scenario",
      "emptyplanned0 scenarios",
    ]);
    expect(screen.queryByRole("list", { name: "Depend on it indirectly" })).not.toBeInTheDocument();
    expect(screen.getByText("None")).toBeInTheDocument();
  });

  it("leaves out the alarm too when no test names the file's features", () => {
    mount("/contents/files/src/empty.ts", zero);
    expect(screen.getByTestId("file-impact-headline").textContent).toBe(
      "empty.ts carries 1 feature and 0 scenarios",
    );
    expect(screen.getByTestId("file-impact-sentence").textContent).toBe(
      "Deleting here affects 1 feature with 0 scenarios.",
    );
    expect(screen.getByText("No test named")).toBeInTheDocument();
  });

  it("lists the anchored features, the alarm tests and the indirect dependents as text", () => {
    mount(`/contents/files/${FILE}`);
    const direct = within(screen.getByRole("list", { name: "Features in this file" }));
    const rows = direct.getAllByRole("listitem");
    expect(rows.map((r) => r.textContent)).toEqual([
      "add-item2 scenarios1 not covered by a test",
      "remove-item1 scenario",
    ]);
    const alarms = within(screen.getByRole("list", { name: "Alarm tests" }));
    expect(alarms.getAllByRole("listitem").map((r) => r.textContent)).toEqual([
      "src/cart/add.spec.ts2 tests",
      "src/cart/remove.spec.ts1 test",
    ]);
    const indirect = within(screen.getByRole("list", { name: "Depend on it indirectly" }));
    expect(indirect.getAllByRole("listitem").map((r) => r.textContent)).toEqual([
      "legacy-exportdeprecatedvia add-item",
      "totalvia add-item",
      "sendvia total",
    ]);
  });

  it("hangs each dependent's curve on the row it depends on", () => {
    mount(`/contents/files/${FILE}`);
    const edges = screen.getByTestId("file-impact-edges");
    const d = (edge: string) => edges.querySelector(`[data-edge="${edge}"]`)?.getAttribute("d");
    // One curve from the file per anchored feature, one per dependent.
    expect(edges.querySelectorAll("path")).toHaveLength(5);
    // Rows are 64 high under a 32 head: row i sits at y = 64 + 64 i. The
    // anchored column ends at x 512, the indirect column at x 844.
    expect(d("shop/cart/add-item>billing/invoice/total")).toBe(
      "M 512 64 C 548 64, 548 128, 584 128",
    );
    // send hangs on total (indirect row 1), not on its anchored root add-item (row 0).
    expect(d("billing/invoice/total>billing/invoice/send")).toBe(
      "M 844 128 C 884 128, 884 192, 844 192",
    );
  });

  it("opens a listed record with the keyboard", async () => {
    mount(`/contents/files/${FILE}`);
    const send = within(screen.getByRole("list", { name: "Depend on it indirectly" })).getByRole(
      "button",
      { name: /send/ },
    );
    send.focus();
    await userEvent.keyboard("{Enter}");
    expect(where()).toBe("/record/billing/invoice/send");
  });

  it("leads back to the files kind through its crumb", async () => {
    mount(`/contents/files/${FILE}`);
    const crumbs = () => screen.getAllByRole("navigation", { name: "Path" })[0];
    expect(
      within(crumbs())
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["Contents", "Code", "Files"]);
    await userEvent.click(within(crumbs()).getByRole("button", { name: "Files" }));
    expect(where()).toBe("/contents/files");
  });

  it("names a file no record is anchored in", () => {
    mount("/contents/files/src/nowhere.ts");
    expect(screen.getByTestId("file-impact-headline")).toHaveTextContent(
      "nowhere.ts carries no feature",
    );
    expect(screen.getByText("No record is anchored in this file")).toBeInTheDocument();
    expect(screen.queryByTestId("file-impact-chart")).not.toBeInTheDocument();
  });

  it("names the anchored records that do not count when no feature in the file counts", async () => {
    mount(`/contents/files/${POLICY_ONLY}`);
    expect(screen.getByTestId("file-impact-headline")).toHaveTextContent(
      "limits.ts carries no feature",
    );
    expect(screen.getByText("No feature in this file counts")).toBeInTheDocument();
    expect(screen.queryByText("No record is anchored in this file")).not.toBeInTheDocument();
    const named = within(screen.getByTestId("file-impact-uncounted"));
    expect(named.getByText("Anchored here")).toBeInTheDocument();
    await userEvent.click(named.getByRole("button", { name: /limits/ }));
    expect(where()).toBe("/record/policy/cart/limits");
  });

  it("speaks German when the reader does", async () => {
    mount(`/contents/files/${FILE}`);
    await act(async () => {
      await i18n.changeLanguage("de");
    });
    // The German words come from the shipped catalogue, composed as the page composes them.
    const catalogue = german.ui["screens-contents"] as Record<string, string>;
    const say = (leaf: string, params: Record<string, string | number>) =>
      catalogue[`fileimpact-${leaf}`].replace(/\{\{(\w+)\}\}/g, (_, n: string) =>
        String(params[n]),
      );
    const count = (leaf: string, n: number) =>
      say(`${leaf}-${n === 1 ? "one" : "other"}`, { count: n });
    const features = count("count-features", 2);
    const scenarios = count("count-scenarios", 3);
    const headline = say("file-carries-features-scenarios-indirect", {
      file: "shared.ts",
      features,
      scenarios,
      indirect: count("count-more-depend-indirectly", 3),
    });
    expect(headline).not.toBe(
      "shared.ts carries 2 features and 3 scenarios, 3 more depend on it indirectly",
    );
    expect(screen.getByTestId("file-impact-headline").textContent).toBe(headline);
    expect(screen.getByTestId("file-impact-sentence").textContent).toBe(
      [
        say("deleting-here-affects-features-scenarios", { features, scenarios }),
        count("count-scenarios-not-covered-test", 1),
        count("count-test-files-raise-alarm", 2),
        count("count-features-depend-indirectly", 3),
      ].join(" "),
    );
  });
});

describe("where the file's place is reached from", () => {
  it("finds a carrying file in the palette by its path and opens its place", async () => {
    mount("/");
    fireEvent.keyDown(document, { key: "k", ctrlKey: true });
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByRole("combobox"), { target: { value: "shared.ts" } });
    const row = within(dialog)
      .getAllByRole("option")
      .find((o) => o.textContent?.includes("Carries 2 features"));
    expect(row).toHaveTextContent(FILE);
    await userEvent.keyboard("{Enter}");
    expect(where()).toBe(`/contents/files/${FILE}`);
    expect(screen.getByTestId("file-impact-page")).toBeInTheDocument();
    expect(resolvePick(`path:${FILE}`)).toEqual({ go: `/contents/files/${FILE}` });
  });

  it("opens the place from a location in the anchors table", async () => {
    mount("/contents/anchor");
    await userEvent.click(screen.getByRole("radio", { name: "Table" }));
    const table = screen.getByRole("table");
    const cell = within(table).getByRole("link", { name: /^src\/cart\/\s*shared\.ts\s*:3$/ });
    expect(cell).toHaveAttribute("href", `/contents/files/${FILE}`);
    expect(within(table).getByText("orphan.ts")).toBeInTheDocument();
    expect(within(table).queryByRole("link", { name: /orphan\.ts/ })).not.toBeInTheDocument();
    await userEvent.click(cell);
    expect(where()).toBe(`/contents/files/${FILE}`);
  });

  it("links no location whose file carries no counted feature", async () => {
    mount("/contents/anchor");
    await userEvent.click(screen.getByRole("radio", { name: "Table" }));
    await userEvent.type(screen.getByPlaceholderText(/Path or record/), "limits.ts");
    const table = within(screen.getByRole("table"));
    expect(table.getByText("limits.ts")).toBeInTheDocument();
    expect(table.queryByRole("link")).not.toBeInTheDocument();
  });

  it("writes the location link in the reader's hash addressing", async () => {
    window.history.replaceState(null, "", "/atlas/#/contents/anchor");
    render(<Atlas model={model} readers={null} addressing="hash" />);
    await userEvent.click(screen.getByRole("radio", { name: "Table" }));
    const cell = within(screen.getByRole("table")).getByRole("link", {
      name: /^src\/cart\/\s*shared\.ts\s*:3$/,
    });
    expect(cell).toHaveAttribute("href", `/atlas/#/contents/files/${FILE}`);
    await userEvent.click(cell);
    expect(window.location.hash).toBe(`#/contents/files/${FILE}`);
  });

  it("opens the place from the record's source view", async () => {
    serveSource(FILE, "shop/cart/add-item");
    mount("/record/shop/cart/add-item");
    const code = screen.getByTestId("section-code");
    await userEvent.click(within(code).getByRole("button", { name: /shared\.ts\s*:3/ }));
    await within(code).findByTestId("source-editor-body");
    await userEvent.click(within(code).getByRole("button", { name: "What depends on this file" }));
    expect(where()).toBe(`/contents/files/${FILE}`);
    delete (Element.prototype as Partial<Element>).scrollIntoView;
  });

  it("offers no place in the source view of a file that carries no counted feature", async () => {
    serveSource(POLICY_ONLY, "policy/cart/limits");
    mount("/record/policy/cart/limits");
    const code = screen.getByTestId("section-code");
    await userEvent.click(within(code).getByRole("button", { name: /limits\.ts\s*:2/ }));
    await within(code).findByTestId("source-editor-body");
    expect(
      within(code).queryByRole("button", { name: "What depends on this file" }),
    ).not.toBeInTheDocument();
    delete (Element.prototype as Partial<Element>).scrollIntoView;
  });
});
