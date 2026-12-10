/** A reader that can stage review changes shows each scenario's source in a
 * glyph that confirms or withdraws it, filters by source, and starts a review
 * over the record from the record's action row. */

import { fireEvent, screen, within } from "@testing-library/react";
import { useState } from "react";
import type { ReviewEntry, ReviewState, StagedSource } from "@/reader/review";
import { scenarioMark, toggleMark } from "@/reader/review-progress";
import { renderInEnglish as render } from "../testing";
import { RecordDetailsPage, type RecordScenario } from "./RecordDetailsPage";
import type { SourceFilter } from "./ScenarioSource";
import { recordOf } from "./storyData.spec-support";

const RECORD = "workspace/board/column";
const base = recordOf(RECORD);

const scenario = (
  id: string,
  source?: RecordScenario["source"],
  proven = true,
): RecordScenario => ({
  id,
  steps: [{ kw: "given", text: `the ${id} case` }],
  proven,
  tests: [],
  source,
});

const scenarios = [
  scenario("derived", "code-review", false),
  scenario("unsourced"),
  scenario("confirmed", "owner"),
  scenario("staged", "code-review"),
  scenario("stale", "code-review"),
];

const entry = (scenario: string, to: StagedSource, stale = false): ReviewEntry => ({
  id: RECORD,
  path: "docs/facets/workspace/board/column.yaml",
  scenario,
  from: "code-review",
  to,
  record_sha256: "0".repeat(64),
  staged_at: "2026-12-06T10:00:00Z",
  staged_by: "reader",
  stale,
});

const state: ReviewState = {
  state_file: "/state/review.json",
  entries: [entry("staged", "owner"), entry("stale", "owner", true)],
  session: { active: false, scope: "" },
};

type Call = [string, ...string[]];

function Page({
  calls,
  list = scenarios,
  running = false,
}: {
  calls: Call[];
  list?: RecordScenario[];
  running?: boolean;
}) {
  const [filter, setFilter] = useState<SourceFilter>("all");
  const [promises, setPromises] = useState<"all" | "open" | "proven">("all");
  const review = {
    setSource: (id: string, s: string, to: StagedSource) => calls.push(["set", id, s, to]),
    clearSource: (id: string, s: string) => calls.push(["clear", id, s]),
  };
  return (
    <RecordDetailsPage
      state="ready"
      tab="record"
      now="2026-12"
      record={{
        ...base,
        scenarios: list,
        scenarioCount: list.length,
        provenCount: list.filter((s) => s.proven).length,
      }}
      scenarioFilter={promises}
      onScenarioFilter={setPromises}
      scenarioReview={{
        marks: Object.fromEntries(list.map((s) => [s.id, scenarioMark(state, RECORD, s)])),
        onMark: (id) => {
          const s = list.find((x) => x.id === id)!;
          toggleMark(review, RECORD, id, scenarioMark(state, RECORD, s));
        },
        filter,
        onFilter: setFilter,
      }}
      reviewSession={{ running, onStart: () => calls.push(["start", RECORD]) }}
    />
  );
}

const glyph = (id: string) => screen.getByTestId(`source-${id}`);
const shown = () =>
  screen
    .getAllByTestId(/^scenario-/)
    .map((card) => card.getAttribute("data-testid")!.slice("scenario-".length))
    .filter((id) => scenarios.some((s) => s.id === id));

describe("the source glyph", () => {
  it("shows each scenario's source state instead of the code review badge", () => {
    render(<Page calls={[]} />);
    expect(glyph("derived")).toHaveAttribute("data-kind", "code-review");
    expect(glyph("unsourced")).toHaveAttribute("data-kind", "none");
    expect(glyph("confirmed")).toHaveAttribute("data-kind", "confirmed");
    expect(glyph("staged")).toHaveAttribute("data-kind", "staged");
    expect(glyph("stale")).toHaveAttribute("data-stale", "true");
    expect(glyph("derived")).toHaveAccessibleName("Code review · Confirm as owner");
    expect(glyph("stale")).toHaveAccessibleName(
      "Confirmation staged · Record changed since staged · Stage again",
    );
    expect(screen.queryByText("Source is code review")).toBeNull();
  });

  it("confirms, withdraws and stages a stale confirmation again", () => {
    const calls: Call[] = [];
    render(<Page calls={calls} />);
    fireEvent.click(glyph("derived"));
    fireEvent.click(glyph("staged"));
    fireEvent.click(glyph("confirmed"));
    fireEvent.click(glyph("stale"));
    expect(calls).toEqual([
      ["set", RECORD, "derived", "owner"],
      ["clear", RECORD, "staged"],
      ["set", RECORD, "confirmed", "none"],
      ["set", RECORD, "stale", "owner"],
    ]);
  });

  it("cannot confirm a scenario that declares a deviation", () => {
    const calls: Call[] = [];
    render(<Page calls={calls} list={[{ ...scenario("defect"), deviation: "nobody wants it" }]} />);
    fireEvent.click(glyph("defect"));
    expect(glyph("defect")).toHaveAttribute("aria-disabled", "true");
    expect(glyph("defect")).toHaveAccessibleName("No source · Deviation declared");
    expect(calls).toEqual([]);
  });

  it("offers only to withdraw a stale owner confirmation beside a deviation", () => {
    const calls: Call[] = [];
    const defect = { ...scenario("stale"), deviation: "nobody wants it" };
    render(<Page calls={calls} list={[defect]} />);
    expect(glyph("stale")).toHaveAccessibleName(
      "Confirmation staged · Record changed since staged · Deviation declared · Undo staged change",
    );
    expect(glyph("stale")).not.toHaveAttribute("aria-disabled");
    fireEvent.click(glyph("stale"));
    expect(calls).toEqual([["clear", RECORD, "stale"]]);
  });

  it("names a staged change to code review or no source as staged and undoes it", () => {
    const calls: Call[] = [];
    const restaged: ReviewState = {
      ...state,
      entries: [entry("unsourced", "code-review"), entry("derived", "none")],
    };
    const list = [scenario("unsourced"), scenario("derived", "code-review")];
    render(
      <RecordDetailsPage
        state="ready"
        tab="record"
        record={{ ...base, scenarios: list }}
        scenarioReview={{
          marks: Object.fromEntries(list.map((s) => [s.id, scenarioMark(restaged, RECORD, s)])),
          onMark: (id) =>
            toggleMark(
              {
                setSource: (r, s, to) => calls.push(["set", r, s, to]),
                clearSource: (r, s) => calls.push(["clear", r, s]),
              },
              RECORD,
              id,
              scenarioMark(
                restaged,
                RECORD,
                list.find((x) => x.id === id)!,
              ),
            ),
          filter: "all",
        }}
      />,
    );
    expect(glyph("unsourced")).toHaveAccessibleName(
      "Code review · Change staged · Undo staged change",
    );
    expect(glyph("derived")).toHaveAccessibleName("No source · Change staged · Undo staged change");
    expect(glyph("derived")).toHaveAttribute("data-pending", "true");
    fireEvent.click(glyph("unsourced"));
    fireEvent.click(glyph("derived"));
    expect(calls).toEqual([
      ["clear", RECORD, "unsourced"],
      ["clear", RECORD, "derived"],
    ]);
  });

  it("only shows the state where the reader cannot stage", () => {
    render(
      <RecordDetailsPage
        state="ready"
        tab="record"
        record={{ ...base, scenarios }}
        scenarioReview={{
          marks: { confirmed: scenarioMark(undefined, RECORD, scenarios[2]) },
          filter: "all",
        }}
      />,
    );
    expect(glyph("confirmed").tagName).toBe("SPAN");
    expect(glyph("confirmed")).toHaveAccessibleName("Confirmed by owner");
  });
});

describe("the source filter", () => {
  it("keeps the scenarios to confirm or the confirmed ones, together with the promise filter", () => {
    render(<Page calls={[]} />);
    const source = screen.getByRole("radiogroup", { name: "Filter by source" });
    fireEvent.click(within(source).getByRole("radio", { name: "to confirm 3" }));
    expect(shown()).toEqual(["derived", "unsourced", "stale"]);
    fireEvent.click(within(source).getByRole("radio", { name: "confirmed 2" }));
    expect(shown()).toEqual(["confirmed", "staged"]);
    fireEvent.click(within(source).getByRole("radio", { name: "to confirm 3" }));
    fireEvent.click(
      within(screen.getByRole("radiogroup", { name: "Filter scenarios" })).getByRole("radio", {
        name: "open 1",
      }),
    );
    expect(shown()).toEqual(["derived"]);
  });
});

describe("the record's review", () => {
  it("starts a review over the record from the action row", () => {
    const calls: Call[] = [];
    render(<Page calls={calls} />);
    const start = screen.getByRole("button", { name: "Start review" });
    expect(start.parentElement).toContainElement(screen.getByRole("button", { name: "Ask Atlas" }));
    fireEvent.click(start);
    expect(calls).toEqual([["start", RECORD]]);
  });

  it("shows the review as running while a session covers the record", () => {
    render(<Page calls={[]} running />);
    expect(screen.queryByRole("button", { name: "Start review" })).toBeNull();
    expect(screen.getByTestId("record-review-running")).toHaveTextContent("Review running");
  });
});
