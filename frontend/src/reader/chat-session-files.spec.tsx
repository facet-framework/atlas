/** Deleting a conversation with `atlas.companion.delete_sessions` on: the
 * reader asks the host to delete the session files, and a host that keeps
 * them does not keep the conversation in the list. The host is the only stand-in:
 * the request the reader sends is what this spec reads. */

import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AgentState } from "@/model";
import { taskflowModel } from "@/model/fixtures";
import { newConversation } from "@/ask/conversations";
import Atlas from "./Atlas";
import { writeSessions } from "./chat";
import type { HostReaders } from "./host";
import { atlasT, uiT } from "./testing";

const model = taskflowModel();
const t = atlasT("en");
const tt = uiT("en");
const SESSION = "711d92e4-96da-44ba-8e5f-0ba5f0e31a68";
const TITLE = "Where is quick add?";

const SIGNED_IN: AgentState = {
  auth: { loggedIn: true, available: true, email: "a@b.c" },
  models: [{ id: "", label: "Default" }],
  model: "",
};

const realFetch = global.fetch;
let sent: { url: string; method: string }[] = [];

function host(status: number, result: string) {
  sent = [];
  global.fetch = jest.fn((input: RequestInfo | URL, init?: RequestInit) => {
    sent.push({ url: String(input), method: init?.method ?? "GET" });
    return Promise.resolve({
      ok: status >= 200 && status < 300,
      status,
      json: () => Promise.resolve({ result }),
    } as Response);
  }) as typeof fetch;
}

beforeEach(() => {
  window.localStorage.clear();
  window.scrollTo = jest.fn();
  writeSessions([
    {
      ...newConversation(1),
      name: TITLE,
      agent: SESSION,
      turns: [
        {
          q: TITLE,
          steps: [],
          answer: "In the tasks module.",
          cites: [],
          running: false,
          note: "",
        },
      ],
    },
  ]);
});

afterEach(() => {
  global.fetch = realFetch;
});

async function deleteConversation(agent: AgentState) {
  const readers: HostReaders = {
    repo: async () => {
      throw new Error("no repository in this spec");
    },
    agent: async () => agent,
    tools: async () => {
      throw new Error("no tools in this spec");
    },
    installed: async () => [],
  };
  window.history.replaceState(null, "", "/ask");
  render(<Atlas model={model} readers={readers} />);
  await act(async () => undefined);
  await userEvent.click(
    screen.getByRole("button", {
      name: tt("ui.screens-plugins.chat-actions-title", { title: TITLE }),
    }),
  );
  await userEvent.click(
    screen.getByRole("menuitem", { name: tt("ui.screens-plugins.chat-delete") }),
  );
  await act(async () => undefined);
}

const deletions = () => sent.filter((r) => r.method === "DELETE");
const listed = () =>
  screen.queryByRole("button", {
    name: tt("ui.screens-plugins.chat-actions-title", { title: TITLE }),
  });

it("asks the host to delete the session files of a deleted conversation when the host offers it", async () => {
  host(200, "deleted");
  await deleteConversation({ ...SIGNED_IN, deleteSessions: true });
  expect(deletions()).toEqual([{ url: `/api/companion/session/${SESSION}`, method: "DELETE" }]);
  expect(listed()).not.toBeInTheDocument();
  expect(
    screen.queryByText(t("ui.reader.chat-conversation-deleted-its-session-files-host")),
  ).not.toBeInTheDocument();
});

it("leaves the session files alone when the host does not offer it", async () => {
  host(200, "deleted");
  await deleteConversation(SIGNED_IN);
  expect(deletions()).toEqual([]);
  expect(listed()).not.toBeInTheDocument();
});

it("removes the conversation and says the files were kept when the host refuses", async () => {
  host(409, "refused");
  await deleteConversation({ ...SIGNED_IN, deleteSessions: true });
  expect(deletions()).toHaveLength(1);
  expect(listed()).not.toBeInTheDocument();
  expect(
    await screen.findByText(t("ui.reader.chat-conversation-deleted-its-session-files-host")),
  ).toBeInTheDocument();
});

it("counts files the host no longer has as deleted", async () => {
  host(404, "not-found");
  await deleteConversation({ ...SIGNED_IN, deleteSessions: true });
  expect(deletions()).toHaveLength(1);
  expect(
    screen.queryByText(t("ui.reader.chat-conversation-deleted-its-session-files-host")),
  ).not.toBeInTheDocument();
});
