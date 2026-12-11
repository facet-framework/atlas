/**
 * The wiki in both layouts on a real model: the reader switches the layout and
 * stays on the page, Ask hands the page to Atlas's chat, and the search finds a
 * page by its title from the keyboard.
 */

import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { derive } from "../derive";
import { taskflowModel } from "../model/fixtures";
import { CallProvider } from "../../../plugins/wiki/src/bus";
import { buildWiki } from "../../../plugins/wiki/src/model/model";
import { THEME_STORAGE_KEY } from "../../../plugins/wiki/src/themes/model";
import { buildView } from "../../../plugins/wiki/src/themes/view";
import { WikiThemes } from "../../../plugins/wiki/src/themes/WikiThemes";
import { VerbsProvider } from "../../../plugins/wiki/src/verbs";

const PAGES: Record<string, string> = {
  "guide/start.md":
    "---\ntitle: Getting started\nstatus: maintained\n---\n\nRead [quick add](atlas:record/tasks/create/quick-add) first.\n",
  "guide/sync.md": "---\ntitle: Sync offline\nstatus: draft\n---\n\nQueued changes wait.\n",
};

function wiki() {
  const source = {
    dir: "docs/wiki",
    pages: PAGES,
    addresses: Object.fromEntries(
      Object.keys(PAGES).map((path) => [path, `wiki:${path.replace(/\.md$/, "")}`]),
    ),
  };
  return buildView({ v: derive(taskflowModel()), wiki: buildWiki(source) }, "Wiki");
}

function show(place: string | null = "guide/start.md") {
  const onAsk = jest.fn(() => true);
  const onNavigate = jest.fn();
  const verbs = {
    open: jest.fn(),
    openScenario: jest.fn(),
    openArea: jest.fn(),
    openCatalogue: jest.fn(),
    openTerm: jest.fn(),
    setRole: jest.fn(),
  };
  const call = jest.fn(async () => ({ ok: true as const, result: {} }));
  const view = render(
    <VerbsProvider verbs={verbs as never}>
      <CallProvider call={call}>
        <WikiThemes
          wiki={wiki()}
          place={place}
          onNavigate={onNavigate}
          onAsk={onAsk}
          onOpenRecord={jest.fn()}
          reducedMotion
        />
      </CallProvider>
    </VerbsProvider>,
  );
  return { ...view, onAsk, onNavigate };
}

beforeEach(() => {
  window.localStorage.clear();
  window.scrollTo = jest.fn();
  Element.prototype.scrollIntoView = jest.fn();
});

it("opens in the Book and keeps the page when the reader switches to Panes", () => {
  show();
  const article = screen.getByTestId("wiki-article");
  expect(within(article).getByRole("heading", { level: 1 })).toHaveTextContent("Getting started");
  fireEvent.click(screen.getAllByRole("button", { name: "Layout" })[0]);
  fireEvent.click(screen.getByRole("menuitemradio", { name: /Panes/ }));
  expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("panes");
  expect(
    within(screen.getByTestId("wiki-article")).getAllByText("Getting started").length,
  ).toBeGreaterThan(0);
  expect(screen.getByTestId("wiki-themes")).toHaveAttribute("data-theme", "panes");
});

it("asks Atlas's chat about the page that is open", () => {
  const { onAsk } = show();
  fireEvent.click(screen.getByRole("button", { name: "Ask" }));
  expect(onAsk).toHaveBeenCalledWith(expect.objectContaining({ label: "Getting started" }));
});

it("finds a page by its title from the keyboard", () => {
  const { onNavigate } = show();
  act(() => {
    fireEvent.keyDown(window, { key: "k", metaKey: true });
  });
  const palette = screen.getByTestId("wiki-search");
  fireEvent.change(within(palette).getByRole("combobox"), {
    target: { value: "sync" },
  });
  fireEvent.keyDown(within(palette).getByRole("combobox"), { key: "Enter" });
  expect(onNavigate).toHaveBeenCalledWith("guide/sync.md");
});
