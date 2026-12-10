/** The review as the mounted app wires it, against a host that answers the
 * review API in memory: the record's action row starts a session over the
 * record, the strip's Next moves on through every unconfirmed scenario even
 * past a source filter, a refused change is said, and a stale entry whose
 * scenario is gone can be dropped. */

import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { loadCorpus } from "@/model";
import { FACETRC, INDEX, RECORDS, SCAN } from "@/model/fixtures";
import i18n from "@/i18n";
import Atlas from "./Atlas";
import type { ReviewEntry, ReviewState } from "./review";

const ID = "tasks/create/quick-add";
const model = loadCorpus({ facetrc: FACETRC, index: INDEX, records: RECORDS, scan: SCAN });

type Call = { method: string; path: string; body?: Record<string, unknown> };

/** A host holding the review state; `refuse` answers the next write with 409. */
function host(initial: ReviewState) {
  let state = initial;
  let version = 0;
  const calls: Call[] = [];
  const h = { calls, refuse: null as string | null };
  const reply = (status: number, body: unknown) =>
    ({
      ok: status < 400,
      status,
      statusText: String(status),
      headers: { get: (name: string) => (name === "ETag" ? `"v${version}"` : null) },
      json: async () => body,
    }) as unknown as Response;
  global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    const method = init?.method ?? "GET";
    if (!path.startsWith("/api/review")) return reply(404, {});
    if (method === "GET") return reply(200, state);
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    calls.push({ method, path, body });
    if (h.refuse) {
      const error = h.refuse;
      h.refuse = null;
      return reply(409, { error });
    }
    if (path === "/api/review/session")
      state = {
        ...state,
        session:
          method === "POST"
            ? { active: true, scope: String(body.scope), started_at: "2026-12-06T10:00:00Z" }
            : { active: false, scope: "" },
      };
    if (path === "/api/review/source" && method === "DELETE")
      state = {
        ...state,
        entries: state.entries.filter((e) => !(e.id === body.id && e.scenario === body.scenario)),
      };
    version++;
    return reply(200, state);
  }) as typeof fetch;
  return h;
}

const idle: ReviewState = {
  state_file: "/state/review.json",
  entries: [],
  session: { active: false, scope: "" },
};
const running: ReviewState = {
  ...idle,
  session: { active: true, scope: ID, started_at: "2026-12-06T10:00:00Z" },
};

let mounted: ReturnType<typeof render> | null = null;
function mount(path: string) {
  window.history.replaceState(null, "", path);
  mounted = render(<Atlas model={model} readers={null} reviewEnabled />);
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

describe("the review in the mounted app", () => {
  it("starts a session over the record from its action row and then shows it running", async () => {
    const h = host(idle);
    mount(`/record/${ID}`);
    fireEvent.click(await screen.findByRole("button", { name: "Start review" }));
    await screen.findByTestId("record-review-running");
    expect(h.calls).toEqual([{ method: "POST", path: "/api/review/session", body: { scope: ID } }]);
    expect(screen.queryByRole("button", { name: "Start review" })).toBeNull();
    expect(screen.getByTestId("review-strip")).toHaveTextContent(ID);
  });

  it("moves Next on through every unconfirmed scenario past the raw view and a source filter and wraps", async () => {
    host(running);
    mount(`/record/${ID}`);
    await screen.findByTestId("review-strip");
    fireEvent.click(
      within(screen.getByRole("radiogroup", { name: "Filter by source" })).getByRole("radio", {
        name: /^confirmed/,
      }),
    );
    expect(screen.queryByTestId("scenario-task-added")).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: "Raw" }));
    expect(screen.queryByTestId("section-promises")).toBeNull();
    const opened: string[] = [];
    for (let i = 0; i < 4; i++) {
      fireEvent.click(screen.getByRole("button", { name: "Next unconfirmed" }));
      await waitFor(() =>
        expect(document.activeElement?.getAttribute("data-testid")).toMatch(/^scenario-/),
      );
      opened.push(document.activeElement!.getAttribute("data-testid")!);
      act(() => (document.activeElement as HTMLElement).blur());
    }
    expect(opened).toEqual([
      "scenario-task-added",
      "scenario-empty-title-rejected",
      "scenario-offline-queue-handoff",
      "scenario-task-added",
    ]);
  });

  it("says a refused change", async () => {
    const h = host(idle);
    mount(`/record/${ID}`);
    const glyph = await screen.findByTestId("source-task-added");
    h.refuse = "refused: owner is invalid beside a deviation";
    fireEvent.click(glyph);
    expect(await screen.findByTestId("review-notice")).toHaveTextContent(
      "Review change refused: owner is invalid beside a deviation",
    );
  });

  it("names a stale entry whose scenario is gone and drops it", async () => {
    const gone: ReviewEntry = {
      id: ID,
      path: "docs/facets/features/tasks/create/quick-add.yaml",
      scenario: "removed-one",
      to: "owner",
      record_sha256: "0".repeat(64),
      staged_at: "2026-12-06T10:00:00Z",
      staged_by: "reader",
      stale: true,
    };
    const h = host({ ...running, entries: [gone] });
    mount(`/record/${ID}`);
    fireEvent.click(await screen.findByRole("button", { name: "1 stale" }));
    expect(await screen.findByTestId("review-notice")).toHaveTextContent(
      `${ID} has no scenario removed-one to open`,
    );
    fireEvent.click(screen.getByTestId("review-drop"));
    await waitFor(() =>
      expect(h.calls).toContainEqual({
        method: "DELETE",
        path: "/api/review/source",
        body: { id: ID, scenario: "removed-one" },
      }),
    );
    await waitFor(() => expect(screen.queryByTestId("review-stale")).toBeNull());
  });
});
