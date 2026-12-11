/** Ask Atlas session folders, driven through the reader as a person uses it. */

import { act, createEvent, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AgentState, AgentStream } from "@/model";
import { taskflowModel } from "@/model/fixtures";
import i18n from "@/i18n";
import Atlas from "./Atlas";
import type { HostReaders } from "./host";
import { atlasT, uiT } from "./testing";
import { MAX_FOLDERS } from "@/ask/conversations";

const model = taskflowModel();
const tt = uiT("en");
const t = atlasT("en");

const SIGNED_IN: AgentState = {
  auth: { loggedIn: true, available: true },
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

const open = (): AgentStream => ({ addEventListener: () => undefined, close: () => undefined });

async function mount() {
  window.history.replaceState(null, "", "/ask");
  const view = render(<Atlas model={model} readers={readers} openStream={open} />);
  await act(async () => undefined);
  return view;
}

const field = () =>
  screen.getByRole("textbox", { name: tt("ui.screens-plugins.chat-question-atlas") });
const sessions = () =>
  screen.getByRole("navigation", { name: tt("ui.screens-plugins.chat-sessions") });
const actionsOf = (title: string) =>
  screen.getByRole("button", { name: tt("ui.screens-plugins.chat-actions-title", { title }) });
const folderToggle = (name: string, count: number) =>
  within(sessions()).getByRole("button", {
    name: `${name}, ${count} conversation${count === 1 ? "" : "s"}`,
  });
const history = () =>
  within(sessions())
    .getByText(new RegExp(`^${tt("ui.screens-plugins.chat-history")} ·`))
    .closest("section")!;

async function ask(question: string) {
  await userEvent.type(field(), `${question}{Enter}`);
  await userEvent.click(screen.getByRole("button", { name: tt("ui.screens-plugins.chat-stop") }));
}

/** Makes a folder from the list's folder button and names it. */
async function newFolder(name: string) {
  await userEvent.click(
    within(sessions()).getByRole("button", { name: tt("ui.screens-plugins.chat-new-folder") }),
  );
  const input = within(sessions()).getByRole("textbox", {
    name: tt("ui.screens-plugins.chat-folder-name"),
  });
  // The new folder's name field takes the focus with its default selected.
  expect(input).toHaveFocus();
  expect(input).toHaveValue(tt("ui.screens-plugins.chat-new-folder"));
  await userEvent.keyboard(`${name}{Enter}`);
}

async function moveTo(title: string, folder: string) {
  await userEvent.click(actionsOf(title));
  await userEvent.click(screen.getByRole("menuitem", { name: folder }));
}

afterEach(() => jest.restoreAllMocks());

beforeEach(() => {
  window.localStorage.clear();
  window.scrollTo = jest.fn();
});

afterEach(async () => {
  await act(async () => {
    await i18n.changeLanguage("en");
  });
});

describe("chat session folders", () => {
  it("files a conversation in a new folder and finds both again after a reload", async () => {
    const view = await mount();
    await ask("Release notes");
    await newFolder("Work");
    expect(folderToggle("Work", 0)).toHaveAttribute("aria-expanded", "true");

    await moveTo("Release notes", "Work");
    const toggle = folderToggle("Work", 1);
    const body = document.getElementById(toggle.getAttribute("aria-controls")!)!;
    expect(within(body).getByText("Release notes")).toBeInTheDocument();
    // Its only conversation left the history, so the history shows no group.
    expect(
      within(sessions()).queryByText(new RegExp(`^${tt("ui.screens-plugins.chat-history")} ·`)),
    ).toBeNull();

    view.unmount();
    await mount();
    const again = folderToggle("Work", 1);
    const bodyAgain = document.getElementById(again.getAttribute("aria-controls")!)!;
    expect(within(bodyAgain).getByText("Release notes")).toBeInTheDocument();
  });

  it("files a conversation in a folder made from its own menu", async () => {
    await mount();
    await ask("Billing question");
    await userEvent.click(actionsOf("Billing question"));
    await userEvent.click(
      screen.getByRole("menuitem", { name: tt("ui.screens-plugins.chat-new-folder") }),
    );
    await userEvent.keyboard("Customers{Enter}");
    expect(folderToggle("Customers", 1)).toBeInTheDocument();
  });

  it("folds a folder shut, keeps it out of reach while shut, and remembers it", async () => {
    const view = await mount();
    await ask("Folded away");
    await newFolder("Archive");
    await moveTo("Folded away", "Archive");
    await userEvent.click(folderToggle("Archive", 1));
    const toggle = folderToggle("Archive", 1);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(document.getElementById(toggle.getAttribute("aria-controls")!)).toHaveAttribute("inert");

    view.unmount();
    await mount();
    expect(folderToggle("Archive", 1)).toHaveAttribute("aria-expanded", "false");
  });

  it("hands a deleted folder's conversations back to the history instead of deleting them", async () => {
    await mount();
    await ask("Keep me");
    await newFolder("Temporary");
    await moveTo("Keep me", "Temporary");
    await userEvent.click(
      screen.getByRole("button", {
        name: tt("ui.screens-plugins.chat-actions-folder-name", { name: "Temporary" }),
      }),
    );
    await userEvent.click(
      screen.getByRole("menuitem", { name: tt("ui.screens-plugins.chat-delete-folder") }),
    );
    expect(within(sessions()).queryByText("Temporary")).toBeNull();
    expect(within(history()).getByText("Keep me")).toBeInTheDocument();
  });

  it("takes a conversation out of its folder", async () => {
    await mount();
    await ask("Back again");
    await newFolder("Work");
    await moveTo("Back again", "Work");
    await moveTo("Back again", tt("ui.screens-plugins.chat-out-folder"));
    expect(folderToggle("Work", 0)).toBeInTheDocument();
    expect(within(history()).getByText("Back again")).toBeInTheDocument();
  });

  it("finds a conversation by the name of its folder", async () => {
    await mount();
    await ask("Quarterly numbers");
    await ask("Lunch plans");
    await newFolder("Finance");
    await moveTo("Quarterly numbers", "Finance");
    const search = within(sessions()).getByRole("searchbox", {
      name: tt("ui.screens-plugins.chat-search-sessions"),
    });
    await userEvent.type(search, "finance");
    expect(within(sessions()).getByText("Quarterly numbers")).toBeInTheDocument();
    expect(within(sessions()).queryByText("Lunch plans")).toBeNull();
  });

  it("moves a conversation dragged onto a folder, and back onto the history", async () => {
    await mount();
    await ask("Drag me");
    await newFolder("Inbox");
    const data = new Map<string, string>();
    const dataTransfer = {
      get types() {
        return [...data.keys()];
      },
      setData: (type: string, value: string) => data.set(type, value),
      getData: (type: string) => data.get(type) ?? "",
      effectAllowed: "all",
      dropEffect: "none",
    };
    const row = within(sessions()).getByText("Drag me").closest("[draggable]")!;
    fireEvent.dragStart(row, { dataTransfer });
    const head = folderToggle("Inbox", 0).parentElement!;
    fireEvent.dragEnter(head, { dataTransfer });
    expect(head).toHaveAttribute("data-drop");
    fireEvent.drop(head, { dataTransfer });
    fireEvent.dragEnd(row, { dataTransfer });
    expect(folderToggle("Inbox", 1)).toBeInTheDocument();

    const moved = within(sessions()).getByText("Drag me").closest("[draggable]")!;
    fireEvent.dragStart(moved, { dataTransfer });
    fireEvent.drop(history(), { dataTransfer });
    expect(folderToggle("Inbox", 0)).toBeInTheDocument();
    expect(within(history()).getByText("Drag me")).toBeInTheDocument();
  });

  it("ignores a drop that carries no session", async () => {
    await mount();
    await ask("Stay here");
    await newFolder("Inbox");
    const head = folderToggle("Inbox", 0).parentElement!;
    const drop = createEvent.drop(head, {
      dataTransfer: { types: ["text/plain"], getData: () => "1" },
    });
    fireEvent(head, drop);
    expect(drop.defaultPrevented).toBe(false);
    expect(folderToggle("Inbox", 0)).toBeInTheDocument();
  });

  it("says so when the browser refuses to store a folder change", async () => {
    await mount();
    await ask("Important");
    await newFolder("Work");
    expect(
      screen.queryByText(t("ui.reader.chat-conversations-not-stored-browser-storage-refused")),
    ).toBeNull();
    jest.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    await userEvent.click(folderToggle("Work", 0));
    expect(
      screen.getByText(t("ui.reader.chat-conversations-not-stored-browser-storage-refused")),
    ).toBeInTheDocument();
  });

  it("keeps the folders when a conversation write is refused and a later one succeeds", async () => {
    const view = await mount();
    await ask("Filed away");
    await newFolder("Work");
    await moveTo("Filed away", "Work");
    await userEvent.click(actionsOf("Filed away"));
    // The pin is a conversation-only write; the browser refuses exactly that one.
    jest.spyOn(Storage.prototype, "setItem").mockImplementationOnce(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    await userEvent.click(
      screen.getByRole("menuitem", { name: tt("ui.screens-plugins.chat-pin") }),
    );
    expect(
      screen.getByText(t("ui.reader.chat-conversations-not-stored-browser-storage-refused")),
    ).toBeInTheDocument();
    await userEvent.click(actionsOf("Filed away"));
    await userEvent.click(
      screen.getByRole("menuitem", { name: tt("ui.screens-plugins.chat-unpin") }),
    );

    view.unmount();
    await mount();
    const toggle = folderToggle("Work", 1);
    const body = document.getElementById(toggle.getAttribute("aria-controls")!)!;
    expect(within(body).getByText("Filed away")).toBeInTheDocument();
  });

  it("clears the search when a new conversation starts, so it cannot be hidden", async () => {
    await mount();
    await ask("Something");
    const search = within(sessions()).getByRole("searchbox", {
      name: tt("ui.screens-plugins.chat-search-sessions"),
    });
    await userEvent.type(search, "zzz");
    await userEvent.click(
      within(sessions()).getByRole("button", {
        name: tt("ui.screens-plugins.chat-new-conversation"),
      }),
    );
    expect(search).toHaveValue("");
  });

  it("shows a pinned conversation in the folder it is filed in, not under Pinned", async () => {
    await mount();
    await ask("Pinned and filed");
    await userEvent.click(actionsOf("Pinned and filed"));
    await userEvent.click(
      screen.getByRole("menuitem", { name: tt("ui.screens-plugins.chat-pin") }),
    );
    await newFolder("Work");
    await moveTo("Pinned and filed", "Work");
    const toggle = folderToggle("Work", 1);
    const body = document.getElementById(toggle.getAttribute("aria-controls")!)!;
    expect(within(body).getByText("Pinned and filed")).toBeInTheDocument();
    expect(
      within(sessions()).queryByText(new RegExp(`^${tt("ui.screens-plugins.chat-pinned")} ·`)),
    ).toBeNull();
  });

  it("moves only what arrives, rows on screen at the first paint stay still", async () => {
    await mount();
    await ask("Already here");
    await newFolder("Work");
    const row = () => within(sessions()).getByText("Already here").closest("[draggable]")!;
    expect(row()).not.toHaveAttribute("data-arrive");
    await moveTo("Already here", "Work");
    expect(row()).toHaveAttribute("data-arrive");
  });

  it("offers no new folder once the folder limit is reached", async () => {
    const folders = Array.from({ length: MAX_FOLDERS }, (_, i) => ({
      id: i + 1,
      name: `F${i + 1}`,
    }));
    window.localStorage.setItem("facet.atlas.state", JSON.stringify({ folders }));
    await mount();
    expect(
      within(sessions()).getByRole("button", { name: tt("ui.screens-plugins.chat-new-folder") }),
    ).toBeDisabled();
  });

  describe("the folder new conversations land in", () => {
    const folderActions = (name: string) =>
      screen.getByRole("button", {
        name: tt("ui.screens-plugins.chat-actions-folder-name", { name }),
      });
    const landHere = () =>
      screen.getByRole("menuitemcheckbox", {
        name: tt("ui.screens-plugins.chat-new-conversations-land-here"),
      });
    const activeToggle = (name: string, count: number) =>
      within(sessions()).getByRole("button", {
        name: `${name}, ${count} conversation${count === 1 ? "" : "s"}, new conversations land here`,
      });
    const newConversation = () =>
      userEvent.click(
        within(sessions()).getByRole("button", {
          name: tt("ui.screens-plugins.chat-new-conversation"),
        }),
      );
    const chooseTarget = async (name: string) => {
      await userEvent.click(folderActions(name));
      await userEvent.click(landHere());
    };

    it("files every new conversation in the chosen folder, opens it, and remembers the choice", async () => {
      const view = await mount();
      await ask("First question");
      await newFolder("Work");
      await chooseTarget("Work");
      expect(activeToggle("Work", 0)).toBeInTheDocument();
      // Folded shut, the folder opens again when a new conversation lands in it.
      await userEvent.click(activeToggle("Work", 0));
      await newConversation();
      const toggle = activeToggle("Work", 1);
      expect(toggle).toHaveAttribute("aria-expanded", "true");
      expect(toggle.parentElement).toHaveAttribute("data-active");
      await userEvent.click(folderActions("Work"));
      expect(landHere()).toHaveAttribute("aria-checked", "true");

      view.unmount();
      await mount();
      expect(activeToggle("Work", 1)).toBeInTheDocument();
    });

    it("keeps one chosen folder, and new conversations return to the history when none is", async () => {
      await mount();
      await ask("First question");
      await newFolder("Work");
      await newFolder("Private");
      await chooseTarget("Work");
      await chooseTarget("Private");
      expect(activeToggle("Private", 0)).toBeInTheDocument();
      expect(folderToggle("Work", 0)).toBeInTheDocument();

      await chooseTarget("Private");
      await newConversation();
      expect(folderToggle("Private", 0)).toBeInTheDocument();
      expect(history()).toHaveTextContent(`${tt("ui.screens-plugins.chat-history")} · 2`);
    });

    it("lets new conversations return to the history once the chosen folder is deleted", async () => {
      await mount();
      await ask("First question");
      await newFolder("Work");
      await chooseTarget("Work");
      await userEvent.click(folderActions("Work"));
      await userEvent.click(
        screen.getByRole("menuitem", { name: tt("ui.screens-plugins.chat-delete-folder") }),
      );
      await newConversation();
      expect(history()).toHaveTextContent(`${tt("ui.screens-plugins.chat-history")} · 2`);
    });
  });
});
