/** Declared labels (`label`) of records and scenarios: Atlas shows a label
 * where it showed the id, keeps the id as the address, and finds a record by
 * the words of its label. A record without a label looks as it always did. */

import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { companionRecord, labelNamed, loadCorpus, type AtlasModel } from "@/model";
import { FACETRC, INDEX, RECORDS, SCAN } from "@/model/fixtures";
import { derive } from "@/derive";
import { buildWorld, placeName } from "@/screens/frame/scene3d";
import { byColumn } from "@/screens/frame/CapabilityPage";
import type { FeatureView } from "@/screens/frame/model";
import { sorted as productSorted } from "@/screens/frame/ProductPage";
import { storeyLabel } from "@/screens/frame/storeyLens";
import { createText } from "@/screens/text";
import Atlas from "./Atlas";
import {
  declaredNames,
  domainViews,
  featureViews,
  lensHits,
  recordOf,
  recordRows,
  searchRows,
  sortRows,
} from "./derive-reader";
import { paletteGroups } from "./palette";
import { atlasT, uiT } from "./testing";

const ID = "tasks/create/quick-add";
const FILE = "docs/facets/features/tasks/create/quick-add.yaml";
// Labels in the team's language (here Swedish); code points keep the letters out of source prose.
const LABEL = "\u00d6ppna posten";
const SCENARIO_LABEL = "L\u00e4gg till en uppgift";
const LONG = "Skapa en uppgift fr\u00e5n en enda rad med lista och prioritet i ett enda steg";

/** The TaskFlow corpus; quick-add and its first scenario carry labels when `labelled`. */
function model(labelled: boolean, label = LABEL): AtlasModel {
  const yaml = labelled
    ? RECORDS[FILE].replace("id: tasks/create/quick-add\n", `id: ${ID}\nlabel: ${label}\n`).replace(
        "    - id: task-added\n",
        `    - id: task-added\n      label: ${SCENARIO_LABEL}\n`,
      )
    : RECORDS[FILE];
  return loadCorpus({
    facetrc: FACETRC,
    index: INDEX,
    records: { ...RECORDS, [FILE]: yaml },
    scan: SCAN,
  });
}

let mounted: ReturnType<typeof render> | null = null;
function mount(path: string, m: AtlasModel) {
  mounted?.unmount();
  window.history.replaceState(null, "", path);
  mounted = render(<Atlas model={m} readers={null} />);
  return mounted;
}

beforeEach(() => {
  window.localStorage.clear();
  window.scrollTo = jest.fn();
});

afterEach(() => {
  mounted?.unmount();
  mounted = null;
});

describe("the model", () => {
  it("carries a record's and a scenario's declared label beside their ids", () => {
    const rec = model(true).byId[ID];
    expect(rec.id).toBe(ID);
    expect(rec.declaredLabel).toBe(LABEL);
    expect(rec.label).toBe(LABEL);
    expect(rec.scenarios[0]).toMatchObject({ id: "task-added", label: SCENARIO_LABEL });
    expect(rec.scenarios[1].label).toBeNull();
  });

  it("names a record without a label by its last id segment and leaves no label set", () => {
    const rec = model(false).byId[ID];
    expect(rec.declaredLabel).toBeNull();
    expect(rec.label).toBe("Quick add");
    expect(rec.scenarios.every((s) => s.label === null)).toBe(true);
  });

  it("reads an empty label as none", () => {
    const rec = model(true, '"  "').byId[ID];
    expect(rec.declaredLabel).toBeNull();
    expect(rec.label).toBe("Quick add");
  });

  it("puts labels only into the view models of a record that declares them", () => {
    const labelled = model(true);
    const plain = model(false);
    const views = featureViews(labelled, derive(labelled));
    const f = views.find((x) => x.id === ID)!;
    expect(f).toMatchObject({ label: LABEL, title: LABEL, slug: "quick-add" });
    expect(f.scenarioLabels).toEqual({ "task-added": SCENARIO_LABEL });
    const bare = featureViews(plain, derive(plain)).find((x) => x.id === ID)!;
    expect("label" in bare).toBe(false);
    expect("scenarioLabels" in bare).toBe(false);
    expect(recordRows([bare])[0]).not.toHaveProperty("label");
    const details = recordOf(labelled, ID)!;
    expect(details.label).toBe(LABEL);
    expect(details.scenarios[0].label).toBe(SCENARIO_LABEL);
    expect(recordOf(plain, ID)).not.toHaveProperty("label");
  });

  it("looks up declared names by id for screens that carry only ids", () => {
    const names = declaredNames(model(true));
    expect(names.record(ID)).toBe(LABEL);
    expect(names.scenario(ID, "task-added")).toBe(SCENARIO_LABEL);
    expect(names.scenario(ID, "empty-title-rejected")).toBeUndefined();
    expect(names.record("tasks/create/nothing")).toBeUndefined();
  });
});

describe("the record page", () => {
  it("heads a labelled record with its label and keeps the id and its copy action", async () => {
    const copy = jest.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText: copy } });
    mount(`/record/${ID}`, model(true));
    expect(screen.getByRole("heading", { level: 1, name: LABEL })).toBeInTheDocument();
    const record = screen.getByTestId("record");
    expect(within(record).getAllByText(ID).length).toBeGreaterThan(0);
    await userEvent.click(screen.getAllByRole("button", { name: "Copy id" })[0]);
    expect(copy).toHaveBeenCalledWith(ID);
  });

  it("names a labelled scenario by its label, with its id as the address beneath", () => {
    mount(`/record/${ID}`, model(true));
    const card = screen.getByTestId("scenario-task-added");
    expect(card).toHaveAccessibleName(SCENARIO_LABEL);
    expect(within(card).getByText(SCENARIO_LABEL)).toBeInTheDocument();
    expect(within(card).getByTestId("scenario-id")).toHaveTextContent("task-added");
    // A scenario without a label keeps its id as its name.
    expect(screen.getByTestId("scenario-empty-title-rejected")).toHaveAccessibleName(
      "empty-title-rejected",
    );
  });

  it("shows the label in the path and the id slug without one", () => {
    mount(`/record/${ID}`, model(true));
    const crumbs = screen.getByRole("navigation", { name: /path|breadcrumb/i });
    expect(within(crumbs).getByText(LABEL)).toBeInTheDocument();
    mount(`/record/${ID}`, model(false));
    expect(screen.getByRole("heading", { level: 1, name: "quick-add" })).toBeInTheDocument();
    expect(screen.queryByText(LABEL)).toBeNull();
  });

  it("keeps a long label whole in the heading", () => {
    mount(`/record/${ID}`, model(true, LONG));
    expect(screen.getByRole("heading", { level: 1, name: LONG })).toHaveAttribute("data-named");
  });
});

describe("the records collection", () => {
  it("finds a record by a word of its label in the team's language and ranks it as a name hit", () => {
    const m = model(true);
    const rows = recordRows(featureViews(m, derive(m)));
    expect(searchRows(rows, "posten").map((r) => r.id)).toEqual([ID]);
    expect(searchRows(rows, "quick-add").map((r) => r.id)).toEqual([ID]);
    expect(lensHits(rows, "\u00f6ppna")[0].id).toBe(ID);
  });

  it("lists a labelled record by its label and an unlabelled one by its slug", async () => {
    mount("/records", model(true));
    await userEvent.click(screen.getByRole("radio", { name: /^List$/ }));
    const list = screen.getByRole("list", { name: "Records" });
    expect(within(list).getByText(LABEL)).toBeInTheDocument();
    expect(within(list).getByText("repeat-rule")).toBeInTheDocument();
  });

  it("names a labelled record's dot in the lens by its label and keeps the id in its tooltip", () => {
    mount("/records", model(true));
    const dot = screen
      .getAllByTestId("lens-dot")
      .find((d) => d.getAttribute("data-lens-id") === ID)!;
    expect(dot.getAttribute("aria-label")).toMatch(new RegExp(`^${LABEL} · `));
    expect(dot.getAttribute("title")).toContain(`${LABEL} · ${ID}`);
  });

  it("names the lens sheet and its promises by their labels", () => {
    const m = model(true);
    mount("/records", m);
    const dot = screen
      .getAllByTestId("lens-dot")
      .find((d) => d.getAttribute("data-lens-id") === ID)!;
    fireEvent.click(dot);
    expect(screen.getByTestId("lens-focus-name")).toHaveTextContent(LABEL);
    const promises = screen.getByTestId("lens-sheet").querySelectorAll(".t-b-lens__promise");
    expect(promises[0]).toHaveTextContent(SCENARIO_LABEL);
    expect(promises[1]).toHaveTextContent("empty-title-rejected");
  });
});

describe("the palette", () => {
  const groupsFor = (query: string, m: AtlasModel) =>
    paletteGroups(query, m, domainViews(m), [], atlasT("en"), uiT("en"));

  it("finds a record by a word of its label and names it by the label, with the id beneath", () => {
    const records = groupsFor("posten", model(true)).groups.find((g) => g.key === "records")!;
    expect(records.items).toHaveLength(1);
    expect(records.items[0]).toMatchObject({ title: LABEL, sub: ID, mono: false, subMono: true });
    expect(
      groupsFor("posten", model(false)).groups.find((g) => g.key === "records"),
    ).toBeUndefined();
  });

  it("keeps an unlabelled record's slug in monospace", () => {
    const records = groupsFor("quick", model(false)).groups.find((g) => g.key === "records")!;
    expect(records.items[0]).toMatchObject({ title: "quick-add", sub: ID, mono: true });
  });

  it("opens the record from a label hit in the shell", async () => {
    mount("/", model(true));
    fireEvent.keyDown(document, { key: "k", ctrlKey: true });
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByRole("combobox"), { target: { value: "posten" } });
    const row = within(dialog)
      .getAllByRole("option")
      .find((o) => o.textContent?.includes(LABEL))!;
    await act(async () => fireEvent.click(row));
    expect(window.location.pathname).toBe(`/record/${ID}`);
  });
});

describe("the product city", () => {
  it("names a labelled record's tower by its label and the others by their last id segment", () => {
    const m = model(true);
    const features = featureViews(m, derive(m));
    const world = buildWorld(domainViews(m), features, "tests", "towers");
    const index = world.floors.findIndex((f) => f.feature.id === ID);
    expect(world.floors[index].feature.title).toBe(LABEL);
    const other = world.floors.find((f) => f.feature.id === "tasks/recurring/repeat-rule")!;
    expect(other.feature.title).toBe("Repeat rule");
    expect(placeName(world, { kind: "floor", index })).toBe(LABEL);
    expect(placeName(world, { kind: "floor", index, storey: 0 })).toBe(
      `${LABEL} · ${SCENARIO_LABEL}`,
    );
    expect(placeName(world, { kind: "floor", index, storey: 1 })).toBe(
      `${LABEL} · empty-title-rejected`,
    );
  });

  it("names an unlabelled record by its id where the city spoke its id", () => {
    const m = model(false);
    const world = buildWorld(domainViews(m), featureViews(m, derive(m)), "tests", "towers");
    const index = world.floors.findIndex((f) => f.feature.id === ID);
    expect(placeName(world, { kind: "floor", index, storey: 0 })).toBe(`${ID} · task-added`);
    expect(storeyLabel(world.floors[index].feature, "fixes", createText("en"))).toMatch(
      new RegExp(`^${ID}: `),
    );
  });
});

describe("sorting by the shown name", () => {
  /** A feature in `shop/cart`, named by `label` when given. */
  const feature = (id: string, label?: string): FeatureView => ({
    id,
    slug: id.split("/").pop()!,
    ...(label ? { label, title: label } : {}),
    domain: "shop",
    capability: "cart",
    summary: "",
    type: "feature",
    lifecycle: "active",
    owner: null,
    createdAt: null,
    scenarios: 1,
    proven: 0,
    anchors: 0,
    tests: 0,
    drift: 0,
    knowledgeOpen: 0,
  });
  // Ids in an order unlike the names: an umlaut, a capital, a slug and a tie.
  const FEATURES = [
    feature("shop/cart/a-zeta", "Zeta route"),
    feature("shop/cart/b-edit", "\u00c4lv route"),
    feature("shop/cart/c-twin", "Twin"),
    feature("shop/cart/d-twin", "Twin"),
    feature("shop/cart/beta"),
  ];
  const ASC = [
    "shop/cart/b-edit",
    "shop/cart/beta",
    "shop/cart/c-twin",
    "shop/cart/d-twin",
    "shop/cart/a-zeta",
  ];
  const DESC = [
    "shop/cart/a-zeta",
    "shop/cart/c-twin",
    "shop/cart/d-twin",
    "shop/cart/beta",
    "shop/cart/b-edit",
  ];

  it("sorts the product table's record column by label, umlauts with their letter", () => {
    const ids = (dir: "asc" | "desc") =>
      productSorted(FEATURES, { key: "id", dir }, "de").map((f) => f.id);
    expect(ids("asc")).toEqual(ASC);
    expect(ids("desc")).toEqual(DESC);
  });

  it("sorts the capability table's record column by label, umlauts with their letter", () => {
    const ids = (dir: "asc" | "desc") =>
      [...FEATURES].sort(byColumn("slug", dir, "de")).map((f) => f.id);
    expect(ids("asc")).toEqual(ASC);
    expect(ids("desc")).toEqual(DESC);
  });

  it("sorts the records table by label and keeps equal labels in id order both ways", () => {
    const rows = recordRows(FEATURES);
    const ids = (dir: "asc" | "desc") => sortRows(rows, "slug", dir, "de").map((r) => r.id);
    expect(ids("asc")).toEqual(ASC);
    expect(ids("desc")).toEqual(DESC);
  });
});

describe("Ask Atlas finding the record a question names", () => {
  const m = () => {
    const base = model(true);
    const list = loadCorpus({
      facetrc: FACETRC,
      index: INDEX,
      records: {
        ...RECORDS,
        [FILE]: RECORDS[FILE].replace(
          "id: tasks/create/quick-add\n",
          `id: ${ID}\nlabel: ${LABEL}\n`,
        ),
        "docs/facets/features/lists/core/list-store.yaml": RECORDS[
          "docs/facets/features/lists/core/list-store.yaml"
        ].replace("id: lists/core/list-store\n", "id: lists/core/list-store\nlabel: Tasks\n"),
      },
      scan: SCAN,
    });
    return { base, list };
  };

  it("takes a label of two words when the question names it as a phrase", () => {
    expect(companionRecord(m().base, `Where does ${LABEL} live?`)?.id).toBe(ID);
    expect(labelNamed(LABEL, `${LABEL.toLowerCase()}x`)).toBe(false);
  });

  it("does not let a short one-word label claim every question with that word", () => {
    const { list } = m();
    expect(labelNamed("Tasks", "Show me the tasks")).toBe(false);
    expect(companionRecord(list, "Show me the tasks of all teams")?.id).not.toBe(
      "lists/core/list-store",
    );
  });
});
