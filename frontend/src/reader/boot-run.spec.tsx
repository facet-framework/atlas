/** The run behind Atlas, driven through the real corpus transport the reader
 * opens: what the boot screen prints for each status the host streams, and the
 * catalogue's "read again" opening a fresh read without leaving the place. */

import germanNavigation from "./locales/de.json";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { FACETRC, INDEX, RECORDS, SCAN } from "@/model/fixtures";
import AtlasLive from "./AtlasLive";
import { chooseOption, chosenLabel } from "@/screens/testing";
import { StandaloneWorkspaces, switchWorkspace } from "./global-workspaces";

// The real corpus the fixtures carry; AtlasLive builds its real model from it.
const source = { facetrc: FACETRC, index: INDEX, records: RECORDS, scan: SCAN };

/** A transport the test answers by hand: each `open` is a fresh one, counted. */
function streamSource() {
  const urls: string[] = [];
  let emit: ((name: string, value: unknown) => void) | undefined;
  const open = (url: string) => {
    urls.push(url);
    const listeners = new Map<string, (event: MessageEvent) => void>();
    emit = (name, value) => listeners.get(name)?.({ data: JSON.stringify(value) } as MessageEvent);
    return {
      addEventListener: (name: string, listener: (event: MessageEvent) => void) => {
        listeners.set(name, listener);
      },
      removeEventListener: (name: string) => {
        listeners.delete(name);
      },
      close: () => listeners.clear(),
    };
  };
  global.EventSource = function (url: string) {
    return open(url);
  } as unknown as typeof EventSource;
  return {
    done: (target: string) => act(async () => emit?.("done", { target })),
    status: (value: unknown) => act(async () => emit?.("status", value)),
    ready: (value: unknown) => act(async () => emit?.("ready", value)),
    failed: (message: string) => act(async () => emit?.("failed", { message })),
    opens: () => urls.length,
    urls,
  };
}

const count = (key: "records" | "files" | "anchors") =>
  document.querySelectorAll(".t-boot__counts b")[["records", "files", "anchors"].indexOf(key)];
const bar = () => screen.getByRole("progressbar", { name: "Progress" });

beforeEach(() => {
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
  window.scrollTo = jest.fn();
});

describe("the boot screen's counts", () => {
  it("draws a dash for each count no phase has taken yet, in one notation for all three", () => {
    streamSource();
    render(<AtlasLive />);
    for (const key of ["records", "files", "anchors"] as const)
      expect(count(key)).toHaveTextContent(/^—$/);
    expect(screen.getByTestId("boot")).not.toHaveTextContent(/\b0\b/);
  });

  it("prints each count the run took, and a zero the search for anchors measured", async () => {
    const transport = streamSource();
    render(<AtlasLive />);
    // The host leaves a zero out of its report: no anchor found in 812 files.
    await transport.status({ phase: "index", done: 812, total: 1852, records: 220, files: 812 });
    expect(count("records")).toHaveTextContent(/^220$/);
    expect(count("files")).toHaveTextContent(/^812$/);
    expect(count("anchors")).toHaveTextContent(/^0$/);
  });
});

describe("the boot screen's bar", () => {
  it("carries no share and says so while the tree is counted, whatever total the host sends", async () => {
    const transport = streamSource();
    render(<AtlasLive />);
    await transport.status({ phase: "enumerate", done: 812, records: 220 });
    expect(bar()).not.toHaveAttribute("aria-valuenow");
    expect(bar()).toHaveAttribute("aria-valuetext", "share not known yet");
    expect(screen.getByText("no share yet")).toHaveTextContent("no share yet");
    // … and one that sends an estimate gets the same bar.
    await transport.status({ phase: "enumerate", done: 400, total: 800, records: 220 });
    expect(bar()).not.toHaveAttribute("aria-valuenow");
    expect(bar()).toHaveAttribute("aria-valuetext", "share not known yet");
    expect(screen.getByText("no share yet")).toBeInTheDocument();
  });

  it("stops saying there is no share once a phase has a denominator", async () => {
    const transport = streamSource();
    render(<AtlasLive />);
    await transport.status({ phase: "enumerate", done: 812, records: 220 });
    expect(screen.getByText("no share yet")).toBeInTheDocument();
    await transport.status({ phase: "index", done: 400, total: 800, records: 220, files: 400 });
    expect(bar()).toHaveAttribute("aria-valuenow");
    expect(Number(bar().getAttribute("aria-valuenow"))).toBeGreaterThan(0);
    expect(screen.queryByText("no share yet")).toBeNull();
  });
});

describe("reading again from the catalogue", () => {
  it("opens a fresh read of the repository and keeps the reader where it stood", async () => {
    const transport = streamSource();
    const user = userEvent.setup();
    window.history.replaceState(null, "", "/contents");
    render(<AtlasLive />);
    await transport.ready(source);
    const run = await screen.findByTestId("hub-run");
    expect(transport.opens()).toBe(1);
    await user.click(within(run).getByRole("button", { name: "read again" }));
    expect(transport.opens()).toBe(2);
    expect(window.location.pathname).toBe("/contents");
    // The surface stays while the new read runs, and takes the new model.
    expect(screen.getByTestId("contents-hub")).toBeInTheDocument();
    await transport.ready(source);
    expect(screen.getByTestId("contents-hub")).toBeInTheDocument();
    expect(window.location.pathname).toBe("/contents");
  });
});

describe("browser host preparation", () => {
  it("shows download progress without presenting downloaded files as scanned files", async () => {
    const transport = streamSource();
    render(<AtlasLive />);
    await transport.status({
      phase: "connect",
      transport: { phase: "download", done: 25, total: 100 },
    });
    expect(screen.getByText("Downloading repository files")).toBeInTheDocument();
    expect(screen.getByText("25 of 100 files ready")).toBeInTheDocument();
    expect(bar()).toHaveAttribute("aria-valuenow", "25");
    expect(count("files")).toHaveTextContent(/^—$/);
    await transport.status({ phase: "connect", transport: { phase: "worker", done: 0, total: 0 } });
    expect(screen.getByText("Starting browser scanner")).toBeInTheDocument();
    expect(bar()).not.toHaveAttribute("aria-valuenow");
    await transport.status({ phase: "index", done: 2, total: 10, files: 2, records: 4 });
    expect(screen.getByText("Indexing anchors")).toBeInTheDocument();
    expect(count("files")).toHaveTextContent(/^2$/);
    expect(screen.queryByText("Starting browser scanner")).not.toBeInTheDocument();
  });
});

it("keeps the mounted bars and composer while a requested workspace loads and commits", async () => {
  const old = "a".repeat(32);
  const target = "b".repeat(32);
  const originalFetch = global.fetch;
  global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    if (path === "/api/global/workspaces" || path === "/api/global/workspaces/validate")
      return {
        ok: true,
        json: async () => ({
          patterns: [],
          default: init?.method === "POST" ? JSON.parse(String(init.body)).default : old,
          totalBytes: 0,
          limitMiB: 128,
          problems: [],
          patternsChecked: {},
          workspaces: [
            { id: old, name: "facet-core", root: "/facet-core", bytes: 0 },
            { id: target, name: "facet-atlas", root: "/facet-atlas", bytes: 0 },
          ],
        }),
      } as Response;
    if (path.startsWith("/api/companion/screen")) {
      return { ok: true, json: async () => ({ id: "test-screen" }) } as Response;
    }
    if (path.startsWith("/api/companion/state"))
      return {
        ok: true,
        json: async () => ({
          auth: { available: true, loggedIn: true },
          navigation: true,
          models: [],
        }),
      } as Response;
    return { status: 404, ok: false, text: async () => "" } as Response;
  });
  const transport = streamSource();
  const user = userEvent.setup();
  try {
    window.history.replaceState(null, "", "/?workspace=" + old);
    render(
      <StandaloneWorkspaces>
        <AtlasLive />
      </StandaloneWorkspaces>,
    );
    await screen.findByTestId("boot");
    await transport.ready(source);
    const head = await screen.findByTestId("shell-head");
    await user.click(screen.getByRole("button", { name: /Ask Atlas/ }));
    const field = screen.getByRole("textbox", { name: "Question to Atlas" });
    await user.type(field, `${germanNavigation.askAtlasProduct}{Enter}`);
    expect(transport.urls).toEqual([
      "/api/corpus?workspace=" + old,
      "/api/corpus?workspace=" + target,
    ]);
    expect(window.location.search).toBe("?workspace=" + old);
    const loader = screen.getByText("facet-atlas").closest(".t-boot");
    expect(loader).toHaveAttribute("data-embedded", "true");
    expect(
      within(loader as HTMLElement).getByRole("img", { name: "Atlas is reading" }),
    ).toBeVisible();
    await transport.status({ phase: "index", done: 50, total: 100, records: 7 });
    expect(within(loader as HTMLElement).getByText("Indexing anchors")).toBeVisible();
    expect(within(loader as HTMLElement).getByTestId("boot-count-records")).toHaveTextContent("7");
    // Loading the next workspace never blocks the current one.
    expect(document.querySelector(".atlas-workspace-page")).not.toHaveAttribute("inert");
    expect(screen.getByTestId("shell-head")).toBe(head);
    expect(screen.getByRole("textbox", { name: "Question to Atlas" })).toBe(field);

    await transport.failed("Target unavailable");
    expect(screen.getByRole("alert")).toHaveTextContent("Target unavailable");
    expect(window.location.search).toBe("?workspace=" + old);
    await user.click(screen.getByRole("button", { name: "Reconnect" }));
    await transport.ready(source);
    expect(window.location.pathname + window.location.search).toBe("/product?workspace=" + target);
    expect(transport.opens()).toBe(3);
    expect(screen.getByRole("button", { name: "Workspace: facet-atlas" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Back.*no earlier place/ })).toBeDisabled();
    expect(screen.getByTestId("shell-head")).toBe(head);
    expect(screen.getByRole("textbox", { name: "Question to Atlas" })).toBe(field);

    const go = (path: string, id: string) =>
      act(() => {
        window.history.pushState(null, "", path + "?workspace=" + id);
        window.dispatchEvent(new PopStateEvent("popstate"));
      });
    const pickWorkspace = async (from: string, to: string) => {
      await user.click(screen.getByRole("button", { name: "Workspace: " + from }));
      await user.click(screen.getByRole("menuitemradio", { name: new RegExp(to) }));
    };

    go("/settings/workspaces", target);
    await pickWorkspace("facet-atlas", "facet-core");
    await transport.ready(source);
    expect(window.location.pathname + window.location.search).toBe(
      "/settings/workspaces?workspace=" + old,
    );
    expect(chosenLabel(screen.getByRole("combobox", { name: "Default workspace" }))).toBe(
      "facet-core · /facet-core",
    );

    const limit = screen.getByRole("spinbutton", { name: /Load limit/ });
    await user.clear(limit);
    await user.type(limit, "64");
    await waitFor(() => expect(screen.getByRole("button", { name: "Save" })).toBeEnabled());
    await user.clear(limit);
    await user.type(limit, "128");
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();

    await chooseOption(
      user,
      screen.getByRole("combobox", { name: "Default workspace" }),
      "facet-atlas · /facet-atlas",
    );
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(transport.urls.at(-1)).toBe("/api/corpus?workspace=" + target);
    await transport.ready(source);
    expect(window.location.pathname + window.location.search).toBe(
      "/settings/workspaces?workspace=" + target,
    );

    go("/record/tasks/create/quick-add", target);
    await pickWorkspace("facet-atlas", "facet-core");
    await transport.ready(source);
    expect(window.location.pathname + window.location.search).toBe("/records?workspace=" + old);
    expect(screen.getByTestId("shell-head")).toBe(head);

    await act(async () => switchWorkspace(target));
    await transport.ready(source);
    expect(window.location.pathname + window.location.search).toBe("/records?workspace=" + target);
    await user.type(field, `${germanNavigation.askMissingTests}{Enter}`);
    await waitFor(() => expect(transport.urls.at(-1)).toContain("screen=test-screen"));
    await transport.done("records:missing-tests");
    expect(screen.getByRole("button", { name: /^Missing tests \d/, pressed: true })).toBeVisible();
    await user.type(field, `${germanNavigation.askCoreFollowup}{Enter}`);
    expect(transport.urls.at(-1)).toBe("/api/corpus?workspace=" + old);
    await transport.ready(source);
    expect(window.location.pathname + window.location.search).toBe("/records?workspace=" + old);
    expect(screen.getByRole("button", { name: /^Missing tests \d/, pressed: true })).toBeVisible();
  } finally {
    global.fetch = originalFetch;
  }
}, 15_000);
