import germanNavigation from "./locales/de.json";
import {
  destinationsFor,
  requestedWorkspaceProduct,
  recordsWorkspaceFollowup,
  workspaceDestinations,
} from "./navigation";

it("keeps a record found through a misspelled topic in the navigation context", () => {
  const unrelated = Array.from({ length: 100 }, (_, i) => ({
    id: `record:domain/capability/other-${i}`,
    path: `/record/domain/capability/other-${i}`,
    label: "Unrelated record",
    description: "",
  }));
  const settings = {
    id: "record:workspace/settings/settings-page",
    path: "/record/workspace/settings/settings-page",
    label: "FACET record: settings page",
    description: "Inspect and change available Atlas preferences.",
  };
  expect(destinationsFor([...unrelated, settings], "show the record about setings")[0]).toBe(
    settings,
  );
});

it("ranks an English search record for a German YAML request", () => {
  const unrelated = Array.from({ length: 110 }, (_, i) => ({
    id: `record:domain/capability/other-${i}`,
    path: `/record/domain/capability/other-${i}`,
    label: "Unrelated YAML record",
    description: "",
  }));
  const search = {
    id: "record:workspace/search/palette",
    path: "/record/workspace/search/palette",
    label: "FACET record: palette",
    description: "Search records, scenarios, files and commands from one palette.",
  };
  expect(
    destinationsFor(
      [...unrelated, search],
      `show the YAML record for ${germanNavigation.search.split(" ")[0]}`,
    )[0],
  ).toEqual({
    ...search,
    rawYaml: true,
  });
});

it.each([
  [germanNavigation.askAtlasProduct, "atlas"],
  [germanNavigation.openAtlasProduct, "atlas"],
  [germanNavigation.openCoreProduct, "facet core"],
  ["Show me Atlas's product page", "atlas"],
  [germanNavigation.explainAtlasProduct, undefined],
])("extracts a workspace only from an explicit product request: %s", (question, name) => {
  expect(requestedWorkspaceProduct(question)).toBe(name);
});

it("adds workspace destinations only when at least two workspaces can open", () => {
  const product = { id: "product", label: "Product", description: "", path: "/product" };
  const core = { id: "core", name: "facet-core" };
  const atlas = { id: "atlas", name: "facet-atlas" };
  expect(workspaceDestinations([product], [core])).toEqual([]);
  expect(workspaceDestinations([product], [core, { ...atlas, limitExceeded: true }])).toEqual([]);
  expect(workspaceDestinations([product], [core, atlas])).toEqual(
    expect.arrayContaining([expect.objectContaining({ workspace: "atlas", path: "/product" })]),
  );
});

it("lists the workspace-qualified missing-tests view and resolves a unique follow-up", () => {
  const local = {
    id: "records:missing-tests",
    label: "Missing tests",
    description: "",
    path: "/records",
    missingTests: true,
  };
  const catalogue = [
    { id: "core", name: "facet-core" },
    { id: "atlas", name: "facet-atlas" },
  ];
  expect(workspaceDestinations([local], catalogue)).toContainEqual(
    expect.objectContaining({
      id: "workspace:core:records:missing-tests",
      records: "missing-tests",
    }),
  );
  expect(recordsWorkspaceFollowup(germanNavigation.askCoreFollowup, catalogue)).toBe("core");
  expect(
    recordsWorkspaceFollowup(germanNavigation.askCoreFollowup, [
      ...catalogue,
      { id: "other", name: "facet-core" },
    ]),
  ).toBeUndefined();
});
