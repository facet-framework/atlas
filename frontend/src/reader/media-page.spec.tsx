/** The Media page of Contents, mounted as the app over a TaskFlow corpus whose
 * records declare images and videos: the gallery and the tree, the search
 * over ids and labels, the full-screen scroll view, and the way to it from
 * the hub, the palette and the menu. */

import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { loadCorpus, type AtlasModel } from "@/model";
import { FACETRC, INDEX, RECORDS, SCAN, taskflowModel } from "@/model/fixtures";
import i18n from "@/i18n";
import Atlas from "./Atlas";
import { filterMedia, mediaEntries, mediaTree, mediaTreeKeys } from "./derive-contents";
import { PINNED_KEY } from "./pinned";

const QUICK = "docs/facets/features/tasks/create/quick-add.yaml";
const SEARCH = "docs/facets/features/search/fulltext/task-search.yaml";

/** TaskFlow with recordings on quick-add (its own, two scenarios, one labelled)
 * and on one scenario of task-search. */
function mediaModel(): AtlasModel {
  const records = { ...RECORDS };
  records[QUICK] = records[QUICK].replace(
    "lifecycle: active",
    "label: Quick Add\nlifecycle: active",
  )
    .replace("contract:", "media: overview.png\ncontract:")
    .replace(
      "- id: task-added",
      "- id: task-added\n      label: Quick entry\n      media: task-added.png",
    )
    .replace(
      "- id: offline-queue-handoff",
      "- id: offline-queue-handoff\n      media: offline/handoff.mp4",
    );
  const firstScenario = /- id: ([a-z0-9-]+)/.exec(records[SEARCH])![1];
  records[SEARCH] = records[SEARCH].replace(
    `- id: ${firstScenario}`,
    `- id: ${firstScenario}\n      media: search.webm`,
  );
  return loadCorpus({ facetrc: FACETRC, index: INDEX, records, scan: SCAN });
}

let mounted: ReturnType<typeof render> | null = null;
function mount(path: string, model: AtlasModel = mediaModel()) {
  mounted?.unmount();
  window.history.replaceState(null, "", path);
  mounted = render(<Atlas model={model} readers={null} />);
  return mounted;
}

// jsdom does not implement modal dialogs or scrolling.
const proto = HTMLDialogElement.prototype;
const dialogMethods = Object.getOwnPropertyDescriptors(proto);
const scrollIntoView = jest.fn();
beforeAll(() => {
  Object.defineProperties(proto, {
    showModal: {
      configurable: true,
      value(this: HTMLDialogElement) {
        this.setAttribute("open", "");
      },
    },
    close: {
      configurable: true,
      value(this: HTMLDialogElement) {
        this.removeAttribute("open");
      },
    },
  });
  Element.prototype.scrollIntoView = scrollIntoView;
});
afterAll(() => {
  for (const key of ["showModal", "close"] as const) {
    const original = dialogMethods[key];
    if (original) Object.defineProperty(proto, key, original);
    else Reflect.deleteProperty(proto, key);
  }
  Reflect.deleteProperty(Element.prototype, "scrollIntoView");
});

beforeEach(() => {
  window.localStorage.clear();
  window.scrollTo = jest.fn();
  scrollIntoView.mockClear();
});

afterEach(async () => {
  mounted?.unmount();
  mounted = null;
  await act(() => i18n.changeLanguage("en"));
});

const cardNames = () =>
  screen
    .getAllByTestId("media-card")
    .map((card) => card.querySelector(".t-c-media-card__name")?.textContent);

describe("the media derivation", () => {
  it("lists each record's own recording first, then its scenarios', with ids and labels", () => {
    const entries = mediaEntries(mediaModel());
    const quick = entries.filter((e) => e.recordId === "tasks/create/quick-add");
    expect(quick.map((e) => [e.key, e.scenarioLabel, e.media.kind])).toEqual([
      ["tasks/create/quick-add", null, "image"],
      ["tasks/create/quick-add#task-added", "Quick entry", "image"],
      ["tasks/create/quick-add#offline-queue-handoff", null, "video"],
    ]);
    expect(quick[0].media.src).toContain("overview.png");
    expect(entries).toHaveLength(4);
    expect(mediaEntries(taskflowModel())).toEqual([]);
  });

  it("filters by record and scenario ids and labels, ignoring case", () => {
    const entries = mediaEntries(mediaModel());
    const keys = (q: string) => filterMedia(entries, q).map((e) => e.key);
    expect(keys("")).toHaveLength(4);
    expect(keys("QUICK ENTRY")).toEqual(["tasks/create/quick-add#task-added"]);
    expect(keys("Offline-Queue")).toEqual(["tasks/create/quick-add#offline-queue-handoff"]);
    expect(keys("search/fulltext")).toHaveLength(1);
    expect(keys("tasks/create")).toHaveLength(3);
    expect(keys("nothing like this")).toEqual([]);
  });

  it("builds a tree of domains, capabilities, records and scenarios with only branches that hold a recording", () => {
    const entries = mediaEntries(mediaModel());
    const tree = mediaTree(entries);
    expect(tree.map((d) => [d.id, d.count])).toEqual([
      ["tasks", 3],
      ["search", 1],
    ]);
    const quick = tree[0].capabilities[0].records[0];
    expect(quick.own?.key).toBe("tasks/create/quick-add");
    expect(quick.scenarios.map((e) => e.scenarioId)).toEqual([
      "task-added",
      "offline-queue-handoff",
    ]);
    expect(mediaTree(filterMedia(entries, "search")).map((d) => d.id)).toEqual(["search"]);
    expect(mediaTreeKeys(mediaTree(filterMedia(entries, "quick")))).toEqual([
      "tasks",
      "tasks/create",
      "tasks/create/quick-add",
    ]);
  });
});

describe("the media page", () => {
  it("is a content kind: its hub tile, its address and its menu pin lead to it", async () => {
    const user = userEvent.setup();
    mount("/contents");
    const tile = screen.getByTestId("kind-media");
    expect(within(tile).getByTestId("tile-figure")).toHaveTextContent("4");
    await user.click(within(tile).getByRole("button", { name: /^Media/ }));
    expect(window.location.pathname).toBe("/contents/media");
    expect(screen.getByTestId("media-page")).toBeInTheDocument();

    mount("/contents");
    await user.click(screen.getByTestId("pin-media"));
    expect(JSON.parse(window.localStorage.getItem(PINNED_KEY) ?? "[]")).toEqual(["media"]);
  });

  it("names each recording by its scenario's or record's label or id and links its record", async () => {
    const user = userEvent.setup();
    mount("/contents/media");
    expect(cardNames()).toEqual([
      "Quick Add",
      "Quick entry",
      "offline-queue-handoff",
      expect.any(String),
    ]);
    const card = screen.getAllByTestId("media-card")[1];
    await user.click(
      within(card).getByRole("button", { name: "tasks/create/quick-add#task-added" }),
    );
    // A scenario's address opens its record at the scenario.
    expect(window.location.pathname).toBe("/record/tasks/create/quick-add/-/task-added");
  });

  it("filters every view by the search and says when nothing matches", async () => {
    const user = userEvent.setup();
    mount("/contents/media");
    const search = screen.getByRole("searchbox", { name: "Search media" });
    await user.type(search, "quick ENTRY");
    expect(cardNames()).toEqual(["Quick entry"]);
    await user.click(screen.getByRole("radio", { name: "Tree" }));
    const tree = screen.getByTestId("media-tree");
    expect(within(tree).getByRole("button", { name: /Quick entry/ })).toBeInTheDocument();
    expect(within(tree).queryByRole("button", { name: /search/ })).toBeNull();

    await user.clear(search);
    await user.type(search, "zzz");
    expect(screen.getByText("No media match “zzz”")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Clear search" }));
    expect(screen.getByRole("searchbox", { name: "Search media" })).toHaveValue("");
  });

  it("shows an empty state when no record declares media", () => {
    mount("/contents/media", taskflowModel());
    expect(screen.getByText("No record declares media")).toBeInTheDocument();
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(screen.queryByRole("button", { name: "Full screen" })).toBeNull();
  });

  it("opens and closes tree branches and shows the chosen recording beside the tree", async () => {
    const user = userEvent.setup();
    mount("/contents/media");
    await user.click(screen.getByRole("radio", { name: "Tree" }));
    const tree = within(screen.getByTestId("media-tree"));
    const domain = tree.getByRole("button", { name: /^tasks/ });
    expect(domain).toHaveAttribute("aria-expanded", "false");
    expect(tree.queryByRole("button", { name: /create/ })).toBeNull();
    await user.click(domain);
    expect(domain).toHaveAttribute("aria-expanded", "true");
    await user.click(tree.getByRole("button", { name: /^create/ }));
    const record = tree.getByRole("button", { name: /Quick Add/ });
    await user.click(record);
    expect(record).toHaveAttribute("aria-expanded", "true");
    const leaf = tree.getByRole("button", { name: /offline-queue-handoff/ });
    await user.click(leaf);
    expect(leaf).toHaveAttribute("aria-current", "true");
    const preview = within(screen.getByTestId("media-preview"));
    expect(preview.getByLabelText("Record video").getAttribute("src")).toContain(
      "offline%2Fhandoff.mp4",
    );
    await user.click(domain);
    expect(domain).toHaveAttribute("aria-expanded", "false");
    expect(tree.queryByRole("button", { name: /offline-queue-handoff/ })).toBeNull();
  });

  it("opens one recording full size with its record's others beside it", async () => {
    const user = userEvent.setup();
    mount("/contents/media");
    await user.click(screen.getByRole("button", { name: "Open Quick entry" }));
    const dialog = within(screen.getByRole("dialog", { name: "Media preview" }));
    // A labelled scenario is named by its label, its id beneath; the record by its label.
    expect(dialog.getByRole("heading", { name: "Quick entry" })).toBeVisible();
    expect(dialog.getByText("task-added")).toBeVisible();
    expect(dialog.getByRole("button", { name: "Quick Add" })).toBeVisible();
    await user.click(dialog.getByRole("button", { name: "Hide context" }));
    await user.keyboard("{ArrowRight}");
    await user.click(dialog.getByRole("button", { name: "Show context" }));
    expect(dialog.getByRole("heading", { name: "offline-queue-handoff" })).toBeVisible();
    // The scenario's name leads to its record, at the scenario.
    await user.click(
      within(dialog.getByRole("heading", { name: "offline-queue-handoff" })).getByRole("button"),
    );
    expect(window.location.pathname).toBe("/record/tasks/create/quick-add/-/offline-queue-handoff");
  });

  it("leaves the viewer closed on return after it opened a record", async () => {
    const user = userEvent.setup();
    mount("/contents/media");
    await user.click(screen.getByRole("button", { name: "Open Quick entry" }));
    const dialog = within(screen.getByRole("dialog", { name: "Media preview" }));
    await user.click(
      within(dialog.getByRole("heading", { name: "Quick entry" })).getByRole("button"),
    );
    expect(window.location.pathname).toBe("/record/tasks/create/quick-add/-/task-added");
    // Back on the media page, nothing opens by itself.
    act(() => {
      window.history.pushState(null, "", "/contents/media");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(screen.getAllByTestId("media-card").length).toBeGreaterThan(0);
    expect(screen.queryByRole("dialog", { name: "Media preview" })).toBeNull();
  });

  it("opens the record at the scenario from the scroll view's name", async () => {
    const user = userEvent.setup();
    mount("/contents/media");
    await user.click(screen.getByRole("button", { name: "Full screen" }));
    const view = within(screen.getByRole("dialog"));
    await user.click(view.getAllByRole("button", { name: "Quick entry" })[0]);
    expect(window.location.pathname).toBe("/record/tasks/create/quick-add/-/task-added");
  });

  it("scrolls through every recording full screen, steps with the keys and closes on Escape", async () => {
    const user = userEvent.setup();
    mount("/contents/media");
    const open = screen.getByRole("button", { name: "Full screen" });
    await user.click(open);
    const view = screen.getByTestId("media-scroll");
    const at = () => within(view).getByTestId("media-scroll-at").textContent;
    const current = () => view.querySelector('[aria-current="true"]')?.getAttribute("aria-label");
    expect(at()).toBe("1 / 4");
    expect(current()).toBe("Quick Add");
    expect(
      within(view)
        .getAllByRole("region")
        .map((r) => r.getAttribute("aria-label")),
    ).toEqual(["Quick Add", "Quick entry", "offline-queue-handoff", expect.any(String)]);
    await user.keyboard("{ArrowDown}");
    expect(at()).toBe("2 / 4");
    expect(current()).toBe("Quick entry");
    await user.keyboard("{PageDown}");
    expect(current()).toBe("offline-queue-handoff");
    expect(scrollIntoView).toHaveBeenCalled();
    await user.keyboard("{PageUp}");
    expect(at()).toBe("2 / 4");
    await user.keyboard("{End}");
    expect(at()).toBe("4 / 4");
    expect(within(view).getByRole("button", { name: "Next medium" })).toBeDisabled();
    await user.keyboard("{Escape}");
    expect(screen.queryByTestId("media-scroll")).toBeNull();
    expect(open).toHaveFocus();
  });

  it("steps through the scroll view with its buttons and closes on the browser's cancel", async () => {
    const user = userEvent.setup();
    mount("/contents/media");
    await user.click(screen.getByRole("button", { name: "Full screen" }));
    const view = screen.getByTestId("media-scroll");
    const at = () => within(view).getByTestId("media-scroll-at").textContent;
    expect(within(view).getByRole("button", { name: "Previous medium" })).toBeDisabled();
    await user.click(within(view).getByRole("button", { name: "Next medium" }));
    await user.click(within(view).getByRole("button", { name: "Next medium" }));
    expect(at()).toBe("3 / 4");
    await user.click(within(view).getByRole("button", { name: "Previous medium" }));
    expect(at()).toBe("2 / 4");
    act(() => {
      view.dispatchEvent(new Event("cancel", { cancelable: true }));
    });
    expect(screen.queryByTestId("media-scroll")).toBeNull();
  });
});
