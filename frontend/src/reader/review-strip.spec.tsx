/** While a review session runs, the strip under the top bar shows the scope,
 * the progress over the scenarios that need the owner, the stale entries and
 * the next step, and leads to the next unconfirmed scenario. */

import { fireEvent, screen } from "@testing-library/react";
import { ReviewStrip } from "@/chrome/ReviewStrip";
import type { AtlasModel } from "@/model";
import { renderInEnglish as render } from "@/screens/testing";
import type { ReviewEntry, ReviewState } from "./review";
import { inScope, nextAfter, openScenario, scopeProgress } from "./review-progress";

const rec = (id: string, scenarios: { id: string; source?: string; deviation?: boolean }[]) => ({
  id,
  scenarios: scenarios.map((s) => ({ id: s.id, deviation: s.deviation ? { reason: "x" } : null })),
  doc: { contract: { scenarios: scenarios.map(({ id, source }) => ({ id, source })) } },
});

const model = {
  recs: [
    rec("shop/cart/checkout", [
      { id: "pays", source: "code-review" },
      { id: "refunds" },
      { id: "owned", source: "owner" },
      { id: "defect", deviation: true },
    ]),
    rec("shop/cart/listing", [{ id: "lists", source: "code-review" }]),
    rec("blog/posts/feed", [{ id: "feeds", source: "code-review" }]),
  ],
} as unknown as AtlasModel;

const entry = (id: string, scenario: string, stale = false): ReviewEntry => ({
  id,
  path: `docs/${id}.yaml`,
  scenario,
  to: "owner",
  record_sha256: "0".repeat(64),
  staged_at: "2026-12-06T10:00:00Z",
  staged_by: "reader",
  stale,
});

const running: ReviewState = {
  state_file: "/state/review.json",
  entries: [
    entry("shop/cart/checkout", "pays"),
    entry("shop/cart/listing", "lists", true),
    entry("blog/posts/feed", "feeds"),
  ],
  session: { active: true, started_at: "2026-12-06T09:00:00Z", scope: "shop" },
};

function Strip(over: Partial<Parameters<typeof ReviewStrip>[0]> = {}) {
  const p = scopeProgress(model, running);
  return (
    <ReviewStrip
      scope={p.scope}
      done={p.done}
      total={p.total}
      stale={p.stale.length}
      onEnd={() => undefined}
      {...over}
    />
  );
}

afterEach(() => jest.restoreAllMocks());

describe("the review strip", () => {
  it("counts the confirmed scenarios in scope and names the stale entries", () => {
    const p = scopeProgress(model, running);
    // Declared and staged owner confirmations count; a deviation does not.
    expect(p).toMatchObject({ total: 4, done: 2 });
    expect(p.open).toEqual([
      { record: "shop/cart/checkout", scenario: "refunds" },
      { record: "shop/cart/listing", scenario: "lists" },
    ]);
    expect(p.stale.map((e) => e.scenario)).toEqual(["lists"]);
    expect(inScope("shop/cart/checkout", "shop")).toBe(true);
    expect(inScope("shopping/x", "shop")).toBe(false);
    const stale: string[] = [];
    render(<Strip onStale={() => stale.push("lists")} />);
    expect(screen.getByTestId("review-strip")).toHaveTextContent("shop");
    expect(screen.getByTestId("review-progress")).toHaveTextContent("2 of 4 confirmed");
    fireEvent.click(screen.getByRole("button", { name: "1 stale" }));
    expect(stale).toEqual(["lists"]);
  });

  it("moves on to a different unconfirmed scenario each time and wraps at the end", () => {
    const p = scopeProgress(model, running);
    const first = nextAfter(p.order, p.open, { record: "shop/cart/checkout" });
    const second = nextAfter(p.order, p.open, first);
    const wrapped = nextAfter(p.order, p.open, second);
    expect([first, second, wrapped]).toEqual([
      { record: "shop/cart/checkout", scenario: "refunds" },
      { record: "shop/cart/listing", scenario: "lists" },
      { record: "shop/cart/checkout", scenario: "refunds" },
    ]);
    // From a confirmed scenario, the next open one after it.
    expect(nextAfter(p.order, p.open, { record: "shop/cart/checkout", scenario: "owned" })).toEqual(
      { record: "shop/cart/listing", scenario: "lists" },
    );
  });

  it("opens the next unconfirmed scenario and ends the session", () => {
    const go: string[] = [];
    let ended = 0;
    const card = document.createElement("article");
    card.dataset.testid = "scenario-refunds";
    document.body.append(card);
    jest.spyOn(window, "requestAnimationFrame").mockImplementation((step) => {
      step(0);
      return 0;
    });
    render(
      <Strip
        onNext={() =>
          openScenario((path) => go.push(path), "/record/shop/cart/checkout", {
            record: "shop/cart/checkout",
            scenario: "refunds",
          })
        }
        onEnd={() => ended++}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Next unconfirmed" }));
    expect(go).toEqual(["/record/shop/cart/checkout"]);
    expect(document.activeElement).toBe(card);
    fireEvent.click(screen.getByRole("button", { name: "End review" }));
    expect(ended).toBe(1);
    card.remove();
  });

  it("shows the apply command as text to select, with no copy button", () => {
    render(<Strip />);
    const command = screen.getByTestId("review-command");
    expect(command.tagName).toBe("CODE");
    expect(command).toHaveTextContent("facet review apply");
    expect(screen.queryByRole("button", { name: /copy/i })).toBeNull();
  });
});

describe("nextAfter", () => {
  const order = [
    { record: "workspace/hosting/source-review", scenario: "strip-progress" },
    { record: "workspace/hosting/source-review", scenario: "strip-next-and-end" },
    { record: "workspace/hosting/registry-review", scenario: "stage-a-confirmation" },
  ];
  // Staged in the opposite order to how the records read.
  const stale = [order[2], order[0]];

  it("starts at the first entry in reading order, not the first one staged", () => {
    expect(nextAfter(order, stale, null)).toEqual(order[0]);
  });

  it("reaches every entry and wraps to the first in reading order", () => {
    const first = nextAfter(order, stale, null);
    const second = nextAfter(order, stale, first);
    expect(second).toEqual(order[2]);
    expect(nextAfter(order, stale, second)).toEqual(order[0]);
  });
});
