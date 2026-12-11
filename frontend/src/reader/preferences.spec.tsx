/** The five reader choices of the settings page, each proven where it acts:
 * the shell's attributes, the stored history, the address after a fresh
 * start, and the chat sessions after a reload. The stored value is never the
 * evidence on its own. */

import { dirname, join } from "node:path";
import { readFileSync } from "node:fs";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AgentState, AgentStream } from "@/model";
import { taskflowModel } from "@/model/fixtures";
import Atlas from "./Atlas";
import type { HostReaders } from "./host";
import { atlasT, uiT } from "./testing";
import { chooseOption, chosenLabel } from "@/screens/testing";
import { HISTORY_KEY, trim, type Place } from "./history";
import { PREFERENCES_KEY, parseHistoryLimit, readPreferences } from "./preferences";
import { CITY_MODE_LABEL, CITY_MODE_NAMES, CITY_MODE_TIPS } from "@/screens/frame/cityMode";

const model = taskflowModel();
const t = atlasT("en");
const tt = uiT("en");
const realMatchMedia = window.matchMedia;

const SIGNED_IN: AgentState = {
  auth: { loggedIn: true, available: true, email: "a@b.c" },
  models: [{ id: "", label: "Default" }],
  model: "",
};

const readers: HostReaders = {
  repo: async () => {
    throw new Error("no repository in this spec");
  },
  agent: async () => SIGNED_IN,
  tools: async () => {
    throw new Error("no tools in this spec");
  },
  installed: async () => [],
};

const silent = (): AgentStream => ({ addEventListener: () => undefined, close: () => undefined });

async function mount(path: string, corpus = model) {
  window.history.replaceState(null, "", path);
  const view = render(<Atlas model={corpus} readers={readers} openStream={silent} />);
  // The host's state arrives after the first paint.
  await act(async () => undefined);
  return view;
}

/** A browser that asks for reduced motion (or not), and nothing else. */
function systemMotion(reduce: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: reduce && query === "(prefers-reduced-motion: reduce)",
    media: query,
    onchange: null,
    addListener: () => undefined,
    removeListener: () => undefined,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
}

const shell = () => screen.getByTestId("app-shell");
const where = () => window.location.pathname;
const segment = (name: string) => screen.getByRole("radiogroup", { name });
const storedPlaces = () =>
  (JSON.parse(window.localStorage.getItem(HISTORY_KEY) ?? "{}") as { places?: Place[] }).places ??
  [];

function seedHistory(paths: string[]) {
  const places = paths.map((path, i) => ({ path, label: path, kind: "area", at: i }));
  window.localStorage.setItem(HISTORY_KEY, JSON.stringify({ places, cursor: places.length - 1 }));
}

beforeEach(() => {
  window.localStorage.clear();
  window.scrollTo = jest.fn();
  systemMotion(false);
});

afterEach(() => {
  window.matchMedia = realMatchMedia;
});

describe("settings, one density", () => {
  it("offers no density and puts none on the shell, even for a stored one", async () => {
    window.localStorage.setItem(PREFERENCES_KEY, JSON.stringify({ density: "compact" }));
    await mount("/settings");
    expect(shell()).not.toHaveAttribute("data-density");
    expect(screen.queryByRole("radiogroup", { name: /Density/ })).not.toBeInTheDocument();
    // The stored-state migration dropped the stored density.
    expect(JSON.parse(window.localStorage.getItem(PREFERENCES_KEY) ?? "{}")).not.toHaveProperty(
      "density",
    );
  });
});

describe("settings, product city", () => {
  /** jsdom has no WebGL: a context that answers what the city asks while it sets itself up. */
  function withWebGl() {
    const fixed: Record<string, unknown> = {
      getProgramParameter: () => true,
      getAttribLocation: () => 0,
      getUniformLocation: () => ({}),
      isContextLost: () => false,
      getExtension: () => ({ loseContext: () => undefined }),
    };
    const gl = new Proxy(
      {},
      {
        get: (_, key: string) =>
          key in fixed ? fixed[key] : /^[A-Z_0-9]+$/.test(key) ? 0 : () => ({}),
      },
    );
    return jest
      .spyOn(HTMLCanvasElement.prototype, "getContext")
      .mockImplementation(() => gl as unknown as RenderingContext);
  }

  it("gives the city the chosen least height, name style and names on hover only, on the product page", async () => {
    const spy = withWebGl();
    const first = await mount("/product");
    // The precondition: by default the city follows the window and names by itself.
    expect(screen.getByTestId("product").style.getPropertyValue("--atlas-city-min")).toBe("");
    expect(screen.getByTestId("city-map")).toHaveAttribute("data-names", "always");
    expect(screen.getByTestId("city-map")).toHaveAttribute("data-labels", "tag");
    first.unmount();

    const settings = await mount("/settings");
    await chooseOption(
      userEvent,
      screen.getByRole("combobox", { name: t("ui.reader-pages.settings-product-city-height") }),
      t("ui.reader-pages.settings-px-pixels", { px: 800 }),
    );
    await chooseOption(
      userEvent,
      screen.getByRole("combobox", { name: t("ui.reader-pages.settings-city-name-style") }),
      t("ui.reader-pages.settings-pin-roof"),
    );
    await userEvent.click(
      screen.getByRole("switch", { name: t("ui.reader-pages.settings-names-only-hover") }),
    );
    settings.unmount();

    await mount("/product");
    expect(screen.getByTestId("product").style.getPropertyValue("--atlas-city-min")).toBe("800px");
    expect(screen.getByTestId("city-map")).toHaveAttribute("data-names", "hover");
    expect(screen.getByTestId("city-map")).toHaveAttribute("data-labels", "pin");
    // The stylesheet gives that height to the page body and the canvas the city
    // fills; the city itself keeps its own floor, so the legend below it stays
    // inside the canvas instead of running over the time slider.
    const css = readFileSync(join(__dirname, "..", "screens", "styles", "frame.css"), "utf8");
    expect(
      css.match(/min-height: var\(--atlas-city-min, max\(360px, 50vh\)\);/g) ?? [],
    ).toHaveLength(2);
    expect(css).toMatch(/\.t-a-city3d \{\s*min-height: 320px;/);
    // Each style has its own drawing: a pin stands above its roof; a name
    // beside its block is drawn by the city itself, under the buildings in
    // front, and the text over the scene is only there to be pointed at,
    // followed and focused.
    expect(css).toMatch(
      /\.t-a-city3d__pin \{\s*position: absolute;\s*transform: translate\(-50%, calc\(-100% - 28px\)\);/,
    );
    expect(css).toMatch(/\.t-a-city3d__names \{[^}]*position: absolute;[^}]*pointer-events: none;/);
    // No name text takes the pointer: the scene finds the name under it, so a
    // building in front of a name keeps its clicks, wheel and drags.
    expect(css).not.toMatch(/\.t-a-city3d__names[^{]*\{[^}]*pointer-events: auto/);
    expect(css).toMatch(
      /\.t-a-city3d__names text:focus-visible \{\s*fill: transparent;\s*stroke: none;/,
    );
    spy.mockRestore();
  });

  it("switches the city between Buildings and Towers, by keyboard too, and keeps the mode across a reload", async () => {
    const spy = withWebGl();
    const first = await mount("/product");
    const modes = () => screen.getByRole("radiogroup", { name: t(CITY_MODE_LABEL) });
    const mode = (name: "buildings" | "towers") =>
      within(modes()).getByRole("radio", { name: t(CITY_MODE_NAMES[name]) });
    // The precondition: the city opens as buildings.
    expect(mode("buildings")).toHaveAttribute("aria-checked", "true");
    expect(screen.getByTestId("city-legend")).not.toHaveAttribute("data-level", "towers");
    // Each mode's tooltip says what its storeys and windows are.
    expect(mode("buildings").querySelector("[title]")).toHaveAttribute(
      "title",
      t(CITY_MODE_TIPS.buildings),
    );
    expect(mode("towers").querySelector("[title]")).toHaveAttribute(
      "title",
      t(CITY_MODE_TIPS.towers),
    );
    act(() => mode("buildings").focus());
    await userEvent.keyboard("{ArrowRight}");
    expect(mode("towers")).toHaveAttribute("aria-checked", "true");
    expect(mode("towers")).toHaveFocus();
    expect(screen.getByTestId("city-legend")).toHaveAttribute("data-level", "towers");
    expect(JSON.parse(localStorage.getItem(PREFERENCES_KEY)!).cityMode).toBe("towers");
    first.unmount();

    const again = await mount("/product");
    expect(mode("towers")).toHaveAttribute("aria-checked", "true");
    await userEvent.click(mode("buildings"));
    expect(mode("buildings")).toHaveAttribute("aria-checked", "true");
    again.unmount();

    // A stored value that is no mode opens Buildings.
    localStorage.setItem(
      PREFERENCES_KEY,
      JSON.stringify({
        ...JSON.parse(localStorage.getItem(PREFERENCES_KEY)!),
        cityMode: "castles",
      }),
    );
    expect(readPreferences().cityMode).toBe("buildings");
    await mount("/product");
    expect(mode("buildings")).toHaveAttribute("aria-checked", "true");
    spy.mockRestore();
  });
});

describe("product view, names on hover", () => {
  it("hides the names of the city and the treemap until hover from the view itself, and keeps it", async () => {
    const first = await mount("/product");
    const toggle = () => screen.getByTestId("names-on-hover");
    const body = () => screen.getByTestId("product").querySelector(".t-a-product__body")!;
    // The precondition: names show by default.
    expect(toggle()).toHaveAttribute("aria-pressed", "false");
    expect(body()).toHaveAttribute("data-names", "always");
    await userEvent.click(toggle());
    expect(toggle()).toHaveAttribute("aria-pressed", "true");
    expect(body()).toHaveAttribute("data-names", "hover");
    await userEvent.click(screen.getByRole("radio", { name: "Treemap" }));
    expect(screen.getByTestId("treemap")).toBeInTheDocument();
    expect(body()).toHaveAttribute("data-names", "hover");
    first.unmount();

    // The settings page shows the same choice.
    await mount("/settings");
    expect(
      screen.getByRole("switch", { name: t("ui.reader-pages.settings-names-only-hover") }),
    ).toBeChecked();
    // The flat views hide their names by the same attribute.
    const css = readFileSync(join(__dirname, "..", "screens", "styles", "frame.css"), "utf8");
    expect(css).toMatch(
      /\.t-a-product__body\[data-names="hover"\] \.t-a-treemap__label,\s*\.t-a-product__body\[data-names="hover"\] \.t-a-city__label \{\s*opacity: 0;/,
    );
  });
});

describe("product view, width", () => {
  it("steps the page through Standard, Wide and Max and keeps the step across a reload", async () => {
    const first = await mount("/product");
    const page = () => screen.getByTestId("product");
    const button = () => screen.getByTestId("product-width");
    // The precondition: the page's own width.
    expect(page()).toHaveAttribute("data-width", "standard");
    expect(button()).toHaveAttribute("title", tt("ui.screens-frame.productwidth-width-standard"));
    // It steps through three widths, so it has no pressed state.
    expect(button()).not.toHaveAttribute("aria-pressed");
    // Its name is the step it goes to, and the keyboard reaches it.
    expect(
      screen.getByRole("button", { name: tt("ui.screens-frame.productwidth-next-width-wide") }),
    ).toBe(button());
    act(() => button().focus());
    expect(button()).toHaveFocus();
    const seen: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      await userEvent.keyboard("{Enter}");
      seen.push(page().getAttribute("data-width")!);
    }
    expect(seen).toEqual(["wide", "max", "standard"]);
    await userEvent.click(button());
    await userEvent.click(button());
    expect(page()).toHaveAttribute("data-width", "max");
    expect(button()).not.toHaveAttribute("aria-pressed");
    expect(button()).toHaveAttribute("title", tt("ui.screens-frame.productwidth-width-max"));
    expect(button()).toHaveAccessibleName(tt("ui.screens-frame.productwidth-next-width-standard"));
    // The step holds for every view of the page.
    await userEvent.click(screen.getByRole("radio", { name: "Treemap" }));
    expect(page()).toHaveAttribute("data-width", "max");
    expect(button()).toBeInTheDocument();
    first.unmount();

    await mount("/product");
    expect(page()).toHaveAttribute("data-width", "max");
    expect(JSON.parse(localStorage.getItem(PREFERENCES_KEY)!).productWidth).toBe("max");
    // The stylesheet draws each step on the page, also under the shell's
    // focus mode, and hides the switch below 768 px.
    const css = readFileSync(join(__dirname, "..", "screens", "styles", "frame.css"), "utf8");
    expect(css).toMatch(
      /\.t-page\.t-a-product\[data-width="wide"\] \{\s*max-width: max\(1600px, min\(2000px, 92vw\)\);/,
    );
    expect(css).toMatch(
      /\.t-page\.t-a-product\[data-width="max"\] \{\s*max-width: none;\s*padding-inline: var\(--t-space-md\);/,
    );
    expect(css).toMatch(
      /\[data-focus="on"\]\[data-layout="desktop"\]\)\s*\.t-page\.t-a-product\[data-width="max"\]/,
    );
    expect(css).toMatch(/@media \(max-width: 767px\) \{\s*\.t-a-width-switch \{\s*display: none;/);
    // The city and the treemap grow in height with the width: at Wide the
    // city and the slider fill the window under the bars, at Max the city
    // alone; never below the city's least height.
    const flat = css.replace(/\s+/g, " ").replace(/\( /g, "(").replace(/ \)/g, ")");
    expect(flat).toContain(
      '[data-width="wide"] :is(.t-a-product__body, .t-a-product__canvas) { min-height: max(var(--atlas-city-min, max(360px, 50vh)), calc(var(--atlas-stage-most) - var(--atlas-time-room))); }',
    );
    expect(flat).toContain(
      '[data-width="max"] :is(.t-a-product__body, .t-a-product__canvas) { min-height: max(var(--atlas-city-min, max(360px, 50vh)), var(--atlas-stage-most)); }',
    );
    expect(flat).toContain("--atlas-stage-most: calc(100dvh - var(--t-layout-chrome-height));");
  });
});

describe("settings, motion", () => {
  it("offers only System and Reduced, and Reduced marks the shell until System is picked", async () => {
    const first = await mount("/settings");
    const motion = () => segment(tt("ui.screens-contents.settings-motion"));
    expect(
      within(motion())
        .getAllByRole("radio")
        .map((r) => r.textContent),
    ).toEqual(["System", tt("ui.screens-contents.settings-reduced")]);
    expect(shell()).not.toHaveAttribute("data-motion");
    await userEvent.click(
      within(motion()).getByRole("radio", { name: tt("ui.screens-contents.settings-reduced") }),
    );
    expect(shell()).toHaveAttribute("data-motion", "reduced");
    first.unmount();

    const again = await mount("/records");
    expect(shell()).toHaveAttribute("data-motion", "reduced");
    again.unmount();

    await mount("/settings");
    await userEvent.click(within(motion()).getByRole("radio", { name: "System" }));
    expect(shell()).not.toHaveAttribute("data-motion");

    // The mark is what the stylesheet Atlas ships turns every animation and transition off on.
    const css = readFileSync(
      join(dirname(require.resolve("@facet-tools/ui/package.json")), "dist/styles.css"),
      "utf8",
    );
    const rule = /\.t-shell\[data-motion="reduced"\] \*,[^{]*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(rule).toMatch(/animation:\s*none !important/);
    expect(rule).toMatch(/transition:\s*none !important/);
  });

  it("marks the shell reduced when the system asks for it, without any choice", async () => {
    systemMotion(true);
    await mount("/");
    expect(shell()).toHaveAttribute("data-motion", "reduced");
    expect(window.localStorage.getItem(PREFERENCES_KEY)).toBeNull();
  });
});

describe("settings, history maximum", () => {
  it("cuts the stored history to the typed maximum at once and keeps it there", async () => {
    seedHistory(["/product", "/records", "/glossary", "/contents"]);
    await mount("/settings/history");
    expect(storedPlaces()).toHaveLength(5);
    const limit = screen.getByRole("textbox", {
      name: tt("ui.screens-contents.settings-maximum"),
    });
    expect(limit).toHaveValue("200");

    await userEvent.clear(limit);
    await userEvent.type(limit, "3");
    expect(storedPlaces().map((p) => p.path)).toEqual([
      "/glossary",
      "/contents",
      "/settings/history",
    ]);
    // The place menu lists what the history holds.
    await userEvent.click(screen.getByRole("button", { name: "History" }));
    const menu = screen.getByRole("menu", { name: "History" });
    expect(within(menu).getAllByRole("menuitem")).toHaveLength(3);
    await userEvent.keyboard("{Escape}");

    // A visit to a new place still keeps three.
    await userEvent.click(
      within(screen.getByRole("navigation", { name: "Areas" })).getByRole("button", {
        name: "Product",
      }),
    );
    expect(where()).toBe("/product");
    expect(storedPlaces().map((p) => p.path)).toEqual([
      "/contents",
      "/settings/history",
      "/product",
    ]);
  });

  it("refuses a maximum that is not a whole number from 1 to 1000 and keeps the last one", async () => {
    seedHistory(["/product", "/records"]);
    await mount("/settings/history");
    const limit = screen.getByRole("textbox", {
      name: tt("ui.screens-contents.settings-maximum"),
    });
    await userEvent.clear(limit);
    await userEvent.type(limit, "0");
    expect(limit).toHaveAttribute("aria-invalid", "true");
    expect(
      screen.getByText(t("ui.reader-pages.settings-whole-number-min-max", { min: 1, max: 1000 })),
    ).toBeInTheDocument();
    expect(storedPlaces()).toHaveLength(3);
  });
});

describe("settings, restore the last place", () => {
  it("opens the last place on a start at /, and the overview once it is switched off", async () => {
    const first = await mount("/product");
    first.unmount();

    const restored = await mount("/");
    expect(where()).toBe("/product");
    expect(screen.queryByTestId("overview")).not.toBeInTheDocument();
    restored.unmount();

    // A deep link wins over the last place.
    const deep = await mount("/records");
    expect(where()).toBe("/records");
    deep.unmount();

    const settings = await mount("/settings/history");
    await userEvent.click(
      screen.getByRole("switch", { name: tt("ui.screens-contents.settings-restore-place") }),
    );
    expect(
      screen.getByRole("switch", { name: tt("ui.screens-contents.settings-restore-place") }),
    ).toHaveAttribute("aria-checked", "false");
    settings.unmount();

    await mount("/");
    expect(where()).toBe("/");
    expect(screen.getByTestId("overview")).toBeInTheDocument();
  });
});

describe("settings, keep chat sessions", () => {
  const field = () =>
    screen.getByRole("textbox", { name: tt("ui.screens-plugins.chat-question-atlas") });
  const sessions = () =>
    screen.getByRole("navigation", { name: tt("ui.screens-plugins.chat-sessions") });

  it("keeps a conversation across a reload while on, and none once switched off", async () => {
    const first = await mount("/ask");
    await userEvent.type(field(), "Will it stay?{Enter}");
    expect(sessions()).toHaveTextContent("Will it stay?");
    first.unmount();

    const kept = await mount("/ask");
    expect(sessions()).toHaveTextContent("Will it stay?");
    kept.unmount();

    const settings = await mount("/settings/history");
    await userEvent.click(
      screen.getByRole("switch", {
        name: tt("ui.screens-contents.settings-keep-chat-sessions"),
      }),
    );
    settings.unmount();

    // Switching off ended the stored conversation …
    const fresh = await mount("/ask");
    expect(sessions()).not.toHaveTextContent("Will it stay?");
    // … and a new one lives only as long as the page.
    await userEvent.type(field(), "Just once{Enter}");
    expect(sessions()).toHaveTextContent("Just once");
    fresh.unmount();

    await mount("/ask");
    expect(sessions()).not.toHaveTextContent("Just once");
  });
});

describe("preferences store", () => {
  it("reads each unknown or malformed field as its default", () => {
    const store = {
      getItem: () =>
        JSON.stringify({
          motion: "full",
          historyLimit: 5000,
          keepChat: "yes",
          restoreLast: false,
          cityHeight: 500,
          cityNames: "never",
          cityLabels: "neon",
          cityMedia: "on",
          storeyLens: "invalid",
          productWidth: "huge",
          cityMode: "castles",
        }),
    };
    expect(readPreferences(store)).toEqual({
      motion: "system",
      restoreLast: false,
      keepChat: true,
      historyLimit: 200,
      followAnswer: false,
      cityHeight: null,
      cityNames: "always",
      cityLabels: "tag",
      cityMedia: false,
      storeyLens: "tests",
      productWidth: "standard",
      cityMode: "buildings",
    });
    expect(readPreferences({ getItem: () => "[1]" }).historyLimit).toBe(200);
    expect(
      readPreferences({ getItem: () => JSON.stringify({ productWidth: "max" }) }).productWidth,
    ).toBe("max");
    expect(
      readPreferences({
        getItem: () => JSON.stringify({ cityHeight: 800, cityNames: "hover", cityLabels: "pin" }),
      }),
    ).toMatchObject({ cityHeight: 800, cityNames: "hover", cityLabels: "pin" });
    // Lightening the windows with media is a choice the reader turns on.
    expect(readPreferences({ getItem: () => JSON.stringify({ cityMedia: true }) }).cityMedia).toBe(
      true,
    );
    // A name style Atlas does not offer reads as the default.
    expect(
      readPreferences({ getItem: () => JSON.stringify({ cityLabels: "map" }) }).cityLabels,
    ).toBe("tag");
  });

  it("takes only whole numbers from 1 to 1000 as a maximum", () => {
    expect(["1", " 50 ", 1000].map(parseHistoryLimit)).toEqual([1, 50, 1000]);
    expect(["", "0", "1.5", "1001", "abc", null].map(parseHistoryLimit)).toEqual([
      null,
      null,
      null,
      null,
      null,
      null,
    ]);
  });

  it("cuts the oldest places first but never the one under the cursor", () => {
    const place = (path: string): Place => ({ path, label: path, kind: "area", at: 0 });
    const v = { places: ["/a", "/b", "/c", "/d"].map(place), cursor: 0 };
    const cut = trim(v, 2);
    expect(cut.places.map((p) => p.path)).toEqual(["/a", "/b"]);
    expect(cut.cursor).toBe(0);
    const end = trim({ ...v, cursor: 3 }, 2);
    expect(end.places.map((p) => p.path)).toEqual(["/c", "/d"]);
    expect(end.cursor).toBe(1);
  });
});

it("shares the saved storey lens between Appearance and Product", async () => {
  const settings = await mount("/settings");
  const select = within(screen.getByTestId("city-settings")).getByRole("combobox", {
    name: "Colour shows",
  });
  expect(chosenLabel(select)).toBe(t("ui.screens-frame.storeylens-test-coverage"));
  await chooseOption(userEvent, select, t("ui.screens-frame.storeylens-bug-fixes"));
  expect(readPreferences().storeyLens).toBe("fixes");
  settings.unmount();

  const product = await mount("/product");
  const control = within(screen.getByTestId("storey-lens"));
  expect(control.getByRole("radio", { name: "Bug fixes" })).toBeChecked();
  await userEvent.click(control.getByRole("radio", { name: "Deviations" }));
  expect(readPreferences().storeyLens).toBe("deviations");
  product.unmount();

  await mount("/settings");
  expect(chosenLabel(screen.getByTestId("storey-lens-setting"))).toBe(
    t("ui.screens-frame.storeylens-deviations"),
  );
});

it.each([
  ["Bug fixes", "/contents/fixed"],
  ["Deviations", "/contents/deviations"],
])("opens the Contents page from the %s ranking", async (label, path) => {
  const [record, ...others] = model.features;
  const fix = {
    commit: "abc1234",
    date: record.createdAt,
    subject: "Fix",
    files: [],
    issue: "",
    recordedBy: "",
  };
  const measured = {
    ...record,
    defects: { ...record.defects, present: true, total: 1, fixes: [fix] },
    scenarios: record.scenarios.map((scenario) => ({
      ...scenario,
      deviation: { reason: "Unexpected result", confirmedBy: "test", trackedAs: "" },
    })),
  };
  await mount("/product", { ...model, features: [measured, ...others] });
  await userEvent.click(
    within(screen.getByTestId("storey-lens")).getByRole("radio", { name: label }),
  );
  const link = within(screen.getByTestId("storey-ranking")).getByRole("link", { name: /^All / });
  expect(link).toHaveAttribute("href", path);
  await userEvent.click(link);
  expect(where()).toBe(path);
});

it.each([
  ["2026-03-02", "2026-03-02", "2026-03-01", "1", "2", "None"],
  ["2026-03-01", "2026-03-01", "2026-02-01", "0", "1", "Not measured"],
])(
  "adds a local-today slider stop only for a fix after the last creation date (%s)",
  async (fixDate, latest, past, pastIndex, max, emptyLabel) => {
    // UTC is already March 3, but UTC−8 is still March 2.
    jest.useFakeTimers({ now: new Date("2026-03-03T03:00:00Z") });
    const offset = jest.spyOn(Date.prototype, "getTimezoneOffset").mockReturnValue(480);
    const [dated, undated] = model.features;
    const fix = {
      commit: "abc1234",
      date: fixDate,
      subject: "Fix",
      files: [],
      issue: "",
      recordedBy: "",
    };
    const first = {
      ...dated,
      createdAt: "2026-03-01",
      defects: { ...dated.defects, present: true, total: 1, fixes: [fix] },
    };
    const second = { ...undated, createdAt: "" };
    const earlier = { ...model.features[2], createdAt: "2026-02-01" };
    const corpus = { ...model, features: [first, second, earlier], assumptions: [] };
    window.localStorage.setItem(PREFERENCES_KEY, JSON.stringify({ storeyLens: "fixes" }));
    try {
      await mount("/product", corpus);
      const slider = screen.getByRole("slider");
      expect(slider).toHaveAttribute("aria-valuetext", latest);
      expect(slider).toHaveAttribute("max", max);
      expect(
        within(screen.getByTestId("treemap")).getByRole("button", {
          name: new RegExp(`^${second.id}:`),
        }),
      ).toBeInTheDocument();
      expect(screen.getByTestId("storey-total")).toHaveTextContent(/^1 fix$/);

      fireEvent.change(slider, { target: { value: pastIndex } });
      expect(slider).toHaveAttribute("aria-valuetext", past);
      expect(
        within(screen.getByTestId("treemap")).queryByRole("button", {
          name: new RegExp(`^${second.id}:`),
        }),
      ).not.toBeInTheDocument();
      expect(screen.getByTestId("storey-total")).toHaveTextContent(emptyLabel);
      fireEvent.click(screen.getByRole("button", { name: "Today" }));
      expect(slider).toHaveAttribute("aria-valuetext", latest);
      expect(
        within(screen.getByTestId("treemap")).getByRole("button", {
          name: new RegExp(`^${second.id}:`),
        }),
      ).toBeInTheDocument();
    } finally {
      offset.mockRestore();
      jest.useRealTimers();
    }
  },
);
