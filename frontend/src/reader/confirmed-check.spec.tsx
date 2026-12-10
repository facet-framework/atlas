/** The owner's check, mounted as the app over the TaskFlow corpus whose
 * quick-add declares `source: owner` on every scenario: each place that shows
 * scenario or record coverage carries it, and only for what is confirmed. */

import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { loadCorpus, type AtlasModel } from "@/model";
import { FACETRC, INDEX, RECORDS, SCAN } from "@/model/fixtures";
import i18n from "@/i18n";
import Atlas from "./Atlas";
import { confirmedIndex } from "./confirmed";
import type { ReviewEntry, ReviewState } from "./review";

const ID = "tasks/create/quick-add";
const FILE = "docs/facets/features/tasks/create/quick-add.yaml";
const SCENARIOS = ["task-added", "empty-title-rejected", "offline-queue-handoff"];

/** quick-add with `source: owner` on the named scenarios. */
function modelOwning(owned: string[]): AtlasModel {
  let yaml = RECORDS[FILE];
  for (const id of owned)
    yaml = yaml.replace(`    - id: ${id}\n`, `    - id: ${id}\n      source: owner\n`);
  return loadCorpus({
    facetrc: FACETRC,
    index: INDEX,
    records: { ...RECORDS, [FILE]: yaml },
    scan: SCAN,
  });
}

const owned = modelOwning(SCENARIOS);

/** The TaskFlow corpus with `source: owner` declared on every scenario. */
function everyOwned(): AtlasModel {
  const records = Object.fromEntries(
    Object.entries(RECORDS).map(([path, yaml]) => [
      path,
      yaml.replace(/(\n {4}- id: [^\n]+\n)( {6}statement:)/g, "$1      source: owner\n$2"),
    ]),
  );
  return loadCorpus({ facetrc: FACETRC, index: INDEX, records, scan: SCAN });
}

let mounted: ReturnType<typeof render> | null = null;
function mount(path: string, model: AtlasModel = owned) {
  mounted?.unmount();
  window.history.replaceState(null, "", path);
  mounted = render(<Atlas model={model} readers={null} />);
}

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  window.scrollTo = jest.fn();
});

afterEach(async () => {
  mounted?.unmount();
  mounted = null;
  await act(() => i18n.changeLanguage("en"));
});

const checks = (root: HTMLElement) => root.querySelectorAll("[data-testid=confirmed-check]").length;

const entry = (scenario: string, stale = false): ReviewEntry => ({
  id: ID,
  path: FILE,
  scenario,
  to: "owner",
  record_sha256: "0".repeat(64),
  staged_at: "2026-12-06T10:00:00Z",
  staged_by: "reader",
  stale,
});

describe("which scenarios and records count as confirmed", () => {
  it("counts declared and current staged owners, leaves stale ones out, and needs every scenario", () => {
    const none = modelOwning([]);
    const staged: ReviewState = {
      state_file: "/state/review.json",
      entries: [
        entry("task-added"),
        entry("empty-title-rejected"),
        entry("offline-queue-handoff", true),
      ],
      session: { active: false, scope: "" },
    };
    expect([...confirmedIndex(none, undefined).scenarios.get(ID)!]).toEqual([]);
    const index = confirmedIndex(none, staged);
    expect([...index.scenarios.get(ID)!]).toEqual(["task-added", "empty-title-rejected"]);
    expect(index.records.has(ID)).toBe(false);
    expect(confirmedIndex(owned, undefined).records.has(ID)).toBe(true);
    expect(confirmedIndex(modelOwning(["task-added"]), undefined).records.has(ID)).toBe(false);
  });

  it("drops the check when a staged change withdraws a declared owner, and keeps it when that change is stale", () => {
    const withdraw = (stale: boolean): ReviewState => ({
      state_file: "/state/review.json",
      entries: [{ ...entry("task-added", stale), to: "none" }],
      session: { active: false, scope: "" },
    });
    const now = confirmedIndex(owned, withdraw(false));
    expect(now.scenarios.get(ID)!.has("task-added")).toBe(false);
    expect(now.records.has(ID)).toBe(false);
    // A stale change is not applied, so the declaration still stands.
    const stale = confirmedIndex(owned, withdraw(true));
    expect(stale.scenarios.get(ID)!.has("task-added")).toBe(true);
    expect(stale.records.has(ID)).toBe(true);
  });
});

describe("a scenario with a deviation", () => {
  it("never carries the check, and the record counts on the remaining scenarios alone", () => {
    // offline-queue-handoff declares a deviation; an owner confirmation is
    // staged on it all the same.
    const yaml = RECORDS[FILE].replace(
      "    - id: offline-queue-handoff\n",
      "    - id: offline-queue-handoff\n      deviation:\n        reason: The queue syncs twice after a flaky reconnect.\n        tracked_as: null\n",
    );
    const withDeviation = (owned: string[]) => {
      let text = yaml;
      for (const id of owned)
        text = text.replace(`    - id: ${id}\n`, `    - id: ${id}\n      source: owner\n`);
      return loadCorpus({
        facetrc: FACETRC,
        index: INDEX,
        records: { ...RECORDS, [FILE]: text },
        scan: SCAN,
      });
    };
    const staged: ReviewState = {
      state_file: "/state/review.json",
      entries: [entry("offline-queue-handoff")],
      session: { active: false, scope: "" },
    };
    const model = withDeviation(["task-added", "empty-title-rejected"]);
    // The precondition: the deviation was read.
    expect(
      model.features
        .find((r) => r.id === ID)!
        .scenarios.find((x) => x.id === "offline-queue-handoff")!.deviation,
    ).not.toBeNull();
    const both = confirmedIndex(model, staged);
    expect(both.scenarios.get(ID)!.has("offline-queue-handoff")).toBe(false);
    expect(both.records.has(ID)).toBe(true);
    const one = confirmedIndex(withDeviation(["task-added"]), staged);
    expect(one.scenarios.get(ID)!.has("offline-queue-handoff")).toBe(false);
    expect(one.records.has(ID)).toBe(false);
  });
});

describe("the check on the Records page", () => {
  it("marks the lens square of a confirmed record, names it and explains it in the legend", async () => {
    mount("/records");
    const square = await waitFor(() => {
      const el = document.querySelector<HTMLElement>(`[data-lens-id="${ID}"]`);
      expect(el).not.toBeNull();
      return el!;
    });
    expect(checks(square)).toBe(1);
    expect(square).toHaveAccessibleName(/Every scenario confirmed by the owner/);
    const others = [...document.querySelectorAll<HTMLElement>("[data-lens-id]")].filter(
      (x) => x.dataset.lensId !== ID,
    );
    expect(others.some((x) => checks(x) > 0)).toBe(false);
    expect(screen.getByRole("list", { name: "Legend" })).toHaveTextContent(
      "Every scenario confirmed by the owner",
    );
  });

  it("marks each confirmed scenario's dot in the lens card", async () => {
    mount("/records");
    fireEvent.click(await screen.findByRole("button", { name: new RegExp(`^${ID} `) }));
    for (const id of SCENARIOS) {
      const dot = await screen.findByTestId(`lens-mark-${id}`);
      expect(dot).toHaveAccessibleName("Confirmed by the owner");
      expect(checks(dot)).toBe(1);
    }
    // The record's own check, after its coverage in the card's head.
    expect(screen.getAllByTestId("record-confirmed")).toHaveLength(1);
  });

  it("keeps a confirmed scenario's dot in its coverage colour when it has no test", async () => {
    // offline-queue: three scenarios, the last without a test; all confirmed.
    const all = everyOwned();
    const id = "sync/queue/offline-queue";
    const rec = all.features.find((r) => r.id === id)!;
    const scenarios = rec.scenarios.filter((x) => !x.deviation);
    const open = scenarios.filter((x) => !x.proven).map((x) => x.id);
    expect(open).toHaveLength(1);
    expect(confirmedIndex(all, undefined).records.has(id)).toBe(true);
    mount("/records", all);
    fireEvent.click(await screen.findByRole("button", { name: new RegExp(`^${id} `) }));
    for (const x of scenarios) {
      const dot = await screen.findByTestId(`lens-mark-${x.id}`);
      expect(checks(dot)).toBe(1);
      expect(dot.classList.contains("t-b-lens__mark--open")).toBe(open.includes(x.id));
    }
  });

  it("puts the record's check after its coverage in the list and the table, in a slot every row keeps", async () => {
    mount("/records");
    for (const view of ["List", "Table"]) {
      fireEvent.click(await screen.findByRole("radio", { name: view }));
      const marks = await screen.findAllByTestId("record-confirmed");
      expect(marks).toHaveLength(1);
      expect(marks[0]).toHaveAccessibleName("Every scenario confirmed by the owner");
      // Every row keeps the check's slot and a fixed-width count, so the bars
      // line up; one slot is filled.
      const slots = screen.getAllByTestId("proof-check-slot");
      expect(slots.length).toBeGreaterThan(1);
      expect(slots.filter((x) => x.childElementCount > 0)).toHaveLength(1);
      for (const slot of slots) expect(slot.parentElement).toHaveClass("t-b-proof--aligned");
    }
  });

  it("puts the record's check on its tile in the focus map", async () => {
    mount("/records");
    fireEvent.click(await screen.findByRole("radio", { name: "Focus map" }));
    const marks = await screen.findAllByTestId("record-confirmed");
    expect(marks).toHaveLength(1);
    expect(marks[0].closest("button")).toHaveAccessibleName(/quick-add/);
  });
});

describe("the check on a record page", () => {
  it("marks each confirmed scenario's square in the mosaic and its card", async () => {
    mount(`/record/${ID}`);
    for (const id of SCENARIOS) {
      const cell = await screen.findByTestId(`mosaic-${id}`);
      expect(checks(cell)).toBe(1);
      expect(cell.querySelector("title")).toHaveTextContent(/· Confirmed by the owner$/);
      expect(screen.getByTestId(`confirmed-${id}`)).toHaveAccessibleName("Confirmed by the owner");
    }
    expect(screen.getByTestId(`mosaic-${SCENARIOS[0]}`).closest("svg")).toHaveAccessibleName(
      /· 3 confirmed by the owner$/,
    );
  });

  it("marks only the confirmed one when one of three is", async () => {
    mount(`/record/${ID}`, modelOwning(["empty-title-rejected"]));
    expect(checks(await screen.findByTestId("mosaic-empty-title-rejected"))).toBe(1);
    expect(checks(screen.getByTestId("mosaic-task-added"))).toBe(0);
    expect(screen.queryByTestId("confirmed-task-added")).toBeNull();
  });
});

describe("the check on the Product page", () => {
  it("marks the chosen record's scenario cells and the record in the selection", async () => {
    mount("/product");
    const tile = await screen.findByRole("button", { name: /quick-add/ });
    fireEvent.click(tile);
    const selection = await screen.findByTestId("selection");
    expect(within(selection).getByTestId("record-confirmed")).toBeInTheDocument();
    expect(checks(selection)).toBe(SCENARIOS.length + 1);
  });
});

describe("the check on capability and domain pages", () => {
  it("marks the confirmed record's card and cells on its capability and its cell on its domain", async () => {
    mount("/domain/tasks/create");
    const card = await screen.findByTestId("card-quick-add");
    expect(within(card).getByTestId("record-confirmed")).toHaveAccessibleName(
      "Every scenario confirmed by the owner",
    );
    // The test mosaic beside the cards: one check per confirmed scenario.
    const mosaics = screen.getByRole("group", { name: "Test mosaic" });
    const row = within(mosaics).getByRole("button", { name: /quick-add/ });
    expect(checks(row)).toBe(SCENARIOS.length);
    expect(checks(mosaics)).toBe(SCENARIOS.length);
    // The table: the record's row has its cells checked.
    fireEvent.click(await screen.findByRole("radio", { name: "Table" }));
    const table = await waitFor(() => {
      const el = document.querySelector<HTMLElement>("table");
      expect(el).not.toBeNull();
      return el!;
    });
    const tr = within(table).getByText("quick-add").closest("tr")!;
    expect(checks(tr)).toBe(SCENARIOS.length);
    expect(checks(table)).toBe(SCENARIOS.length);
    mounted?.unmount();
    // The domain: one cell per record, quick-add's checked.
    mount("/domain/tasks");
    await waitFor(() => expect(checks(document.body)).toBe(1));
  });
});

describe("the check in the promise mosaic", () => {
  it("marks each confirmed promise's cell and explains it", async () => {
    mount("/contents/promises");
    fireEvent.click(await screen.findByRole("radio", { name: /Mosaic/ }));
    const mosaic = await screen.findByTestId("promise-mosaic");
    // Three cells and the swatch that explains them.
    expect(checks(mosaic)).toBe(SCENARIOS.length + 1);
    expect(mosaic).toHaveTextContent("Confirmed by the owner");
    // Read aloud with its record: how many the owner confirmed.
    const rec = within(mosaic).getByRole("button", { name: /quick-add/ });
    expect(rec).toHaveTextContent(/· 3 confirmed by the owner$/);
  });
});
