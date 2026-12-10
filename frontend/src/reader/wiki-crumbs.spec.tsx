/** The wiki page's path names the wiki in the reader's language, not by a key. */

import { render, screen, within } from "@testing-library/react";
import { taskflowModel } from "@/model/fixtures";
import Atlas from "./Atlas";

beforeEach(() => {
  window.localStorage.clear();
  window.scrollTo = jest.fn();
});

it("names the first crumb of a wiki page Wiki, never a translation key", async () => {
  window.history.replaceState(null, "", "/p/wiki/guide/start.md");
  const section = {
    dir: "wiki",
    pages: { "guide/start.md": "# Start\n\nHello.\n" },
    addresses: { "guide/start.md": "wiki:guide/start" },
  };
  render(<Atlas model={taskflowModel()} readers={null} pluginSections={{ wiki: section }} />);
  const path = (await screen.findAllByRole("navigation", { name: "Path" }))[0];
  expect(within(path).getByRole("button", { name: "Wiki" })).toBeInTheDocument();
  expect(path.textContent).not.toContain("shell.nav.item");
});
