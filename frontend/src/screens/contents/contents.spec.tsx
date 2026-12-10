import { nf, pct } from "./charts";
import { germanLabel } from "@/i18n/testing-labels.spec-support";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fireEvent, screen, within } from "@testing-library/react";
import { renderInEnglish as render, renderInEnglish } from "../testing";
import { createText } from "../text";
import {
  BandChart,
  BarChart,
  CalendarHeatmap,
  layoutTreemap,
  ShareBar,
  Sparkline,
  Sunburst,
  Treemap,
} from "@facet-tools/ui";
import {
  capOf,
  Gwt,
  InlineMd,
  KindFrame,
  MiniStat,
  PathRef,
  RecordRef,
  short,
  splitGwt,
  stripMd,
} from "./frame";
import { ContentsHub } from "./Hub";
import { PromisesPage } from "./Promises";
import { KnowledgePage, OperationsPage, ProvenancePage } from "./Registry";
import { CalibrationPage, TaxonomyPage } from "./Structure";
import { ageDays, ageWord, DeviationsPage, DriftPage, FixedPage, TestsPage } from "./Evidence";
import { AnchorsPage, FilesPage, RulesPage } from "./Code";
import { GlossaryPage, validateProposal, type ProposalState } from "./Glossary";
import { desk, mob, tab } from "./kit.spec-support";
import { SUMMARY } from "../../fixtures/summary";
import * as D from "./data.spec-support";
import type { GlossaryTerm } from "./model";

const noop = () => undefined;

/** The German text function, for pure helpers that take one. */
function germanText() {
  return createText("en").t;
}

describe("charts", () => {
  it("formats numbers in English and renders unmeasured shares as a dash", () => {
    expect(nf(4812)).toBe("4,812");
    expect(pct(null)).toBe("—");
    expect(pct(0.284)).toBe("28 %");
  });

  it("lays out a treemap that fills the rectangle", () => {
    const cells = layoutTreemap([{ value: 6 }, { value: 3 }, { value: 1 }], {
      x: 0,
      y: 0,
      w: 100,
      h: 50,
    });
    const area = cells.reduce((a, c) => a + c.w * c.h, 0);
    expect(cells).toHaveLength(3);
    expect(Math.round(area)).toBe(5000);
    expect(layoutTreemap([], { x: 0, y: 0, w: 1, h: 1 })).toEqual([]);
    expect(layoutTreemap([{ value: 1 }, { value: 1 }], { x: 0, y: 0, w: 10, h: 40 })[1].y).toBe(20);
  });

  it("reports picks from bars, calendar days, pyramid-free treemap cells", () => {
    const pick = jest.fn();
    render(
      <>
        <BarChart
          label="Balken"
          bars={[{ key: "a", label: "A", value: 3, meta: "m" }]}
          onValueChange={pick}
        />
        <BarChart label="Quiet" bars={[{ key: "b", label: "B", value: 1 }]} />
        <CalendarHeatmap
          label="Calendar"
          days={[
            { date: "2026-07-27", count: 4 },
            { date: "2026-08-01", count: 1 },
          ]}
          from="2026-07-27"
          to="2026-08-10"
          value="2026-07-27"
          onValueChange={pick}
        />
        <Treemap
          label="Map"
          items={[
            { key: "x", label: "internal/facet", value: 40, sub: "s", heat: 1 },
            { key: "y", label: "y", value: 1 },
          ]}
          onValueChange={pick}
          value="x"
        />
        <Sparkline label="History" values={[1, 3, 2]} />
        <Sparkline label="One item" values={[1]} />
        <ShareBar label="Anteile" parts={[{ key: "a", value: 1, tone: "ok" }]} />
        <ShareBar label="Empty" parts={[{ key: "a", value: 0, tone: "ok" }]} />
      </>,
    );
    fireEvent.click(screen.getByRole("button", { name: /A\s*3/ }));
    fireEvent.click(
      within(screen.getByRole("group", { name: "Busiest days" })).getAllByRole("button")[0],
    );
    fireEvent.click(screen.getByRole("button", { name: "internal/facet: 40" }));
    // Picking the value that is already selected clears it.
    expect(pick.mock.calls.map((c) => c[0])).toEqual(["a", null, null]);
    expect(screen.getByRole("img", { name: /^Calendar/ })).toBeInTheDocument();
  });

  it("draws a sunburst and a band chart with their names", () => {
    render(
      <>
        <Sunburst
          label="Sunburst"
          selected="d1/c1"
          nodes={[
            {
              key: "d1",
              label: "D",
              value: 2,
              children: [
                { key: "d1/c1", label: "C", value: 1, tone: "warn" },
                { key: "d1/c2", label: "C2", value: 1 },
              ],
            },
            { key: "d2", label: "E", value: 1 },
          ]}
          center={<span>Center</span>}
        />
        <Sunburst label="Empty" nodes={[]} />
        <BandChart
          label="Band"
          min={2}
          max={33}
          median={9}
          band={{ low: 2, high: 9 }}
          values={[1, 5, 20]}
        />
      </>,
    );
    expect(screen.getByRole("figure", { name: "Sunburst" })).toBeInTheDocument();
    expect(screen.getByText("Center")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: /^Band/ })).toBeInTheDocument();
  });
});

describe("frame", () => {
  it("splits Given/When/Then across lines and keywords", () => {
    expect(splitGwt("Given a\nAnd b\nWhen c\nThen d\ncontinued")).toEqual({
      given: "a and b",
      when: "c",
      then: "d continued",
    });
    expect(splitGwt("Given x\nAnd w\nWhen y\nThen z")).toEqual({
      given: "x and w",
      when: "y",
      then: "z",
    });
    expect(splitGwt("Then a\nBut b").then).toBe("a but b");
    expect(splitGwt("Given x\nWhen y\nThen z")).toEqual({ given: "x", when: "y", then: "z" });
    expect(splitGwt("loose text")).toEqual({ given: "loose text", when: "", then: "" });
    expect(short("a/b/c")).toBe("c");
    expect(capOf("a/b/c")).toBe("a/b");
  });

  it("renders the path, the finding and the view switch, and reports both", () => {
    const onView = jest.fn();
    const onCrumb = jest.fn();
    render(
      <KindFrame
        kindLabel="Scenarios"
        group="Registry"
        figure={3}
        of={9}
        tone="warn"
        sentence="Sentence"
        lead="Lead"
        views={[
          { value: "a", label: "A", icon: "list" },
          { value: "b", label: "B", icon: "grid" },
        ]}
        view="a"
        onView={onView}
        onCrumb={onCrumb}
        toolbar={<span>Tool</span>}
        aside={<span>Page</span>}
        stats={<MiniStat label="unmeasured" value={null} />}
      >
        <Gwt text="Given g\nWhen w\nThen t" compact />
        <Gwt text="" />
        <RecordRef id="a/b/c" onOpen={onCrumb} />
        <PathRef path="x.go" />
      </KindFrame>,
    );
    fireEvent.click(screen.getByRole("radio", { name: /B/ }));
    fireEvent.click(screen.getByRole("button", { name: "Contents" }));
    fireEvent.click(screen.getByRole("button", { name: "Registry" }));
    fireEvent.click(screen.getByTitle("a/b/c"));
    expect(onView).toHaveBeenCalledWith("b");
    expect(onCrumb.mock.calls.map((c) => c[0])).toEqual(["contents", "Registry", "a/b/c"]);
    expect(screen.getByRole("heading", { name: "Sentence" })).toBeInTheDocument();
    expect(screen.getByTitle("not measured")).toHaveTextContent("—");
    expect(screen.getByText("Tool")).toBeInTheDocument();
  });

  it("renders a toolbar without views", () => {
    render(
      <KindFrame kindLabel="K" group="G" sentence="S" toolbar={<span>Tool only</span>}>
        x
      </KindFrame>,
    );
    expect(screen.getByText("Tool only")).toBeInTheDocument();
  });
});

describe("ContentsHub", () => {
  it("shows all fourteen kinds with figures, and opens a kind or one of its views", () => {
    const onOpen = jest.fn();
    render(
      <ContentsHub state="ready" kinds={D.contentKinds} headline={D.hubHeadline} onOpen={onOpen} />,
    );
    expect(D.contentKinds).toHaveLength(14);
    const tile = screen.getByTestId("kind-promises");
    expect(within(tile).getByText(nf(D.promiseTotals.total))).toBeInTheDocument();
    fireEvent.click(within(tile).getByRole("button", { name: /Scenarios/ }));
    fireEvent.click(within(tile).getByRole("button", { name: "Mosaic" }));
    expect(onOpen.mock.calls).toEqual([["promises"], ["promises", "mosaic"]]);
    expect(
      within(screen.getByTestId("kind-glossary")).getByTitle("not measured"),
    ).toBeInTheDocument();
  });

  it("loads as skeleton tiles with unmeasured figures", () => {
    render(<ContentsHub state="loading" kinds={[]} />);
    expect(screen.getByTestId("contents-hub")).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("heading", { name: /Counting/ })).toBeInTheDocument();
  });
});

describe("PromisesPage", () => {
  const base = {
    totals: D.promiseTotals,
    records: D.promiseRecords,
    page: 1,
    pageSize: 25,
    total: D.promiseItems.length,
    query: "",
    facets: [{ key: "open", label: "open" }],
  };

  it("lists promises and selects one into the Given/When/Then reader", () => {
    const onSelect = jest.fn();
    const onOpenRecord = jest.fn();
    const sel = D.promiseItems.find((i) => i.tests.length) ?? D.promiseItems[0];
    render(
      <PromisesPage
        {...base}
        view="list"
        items={D.promiseItems.slice(0, 25)}
        selected={sel}
        onSelect={onSelect}
        onOpenRecord={onOpenRecord}
      />,
    );
    fireEvent.click(
      within(screen.getByRole("list", { name: "Scenarios" })).getAllByRole("button")[1],
    );
    expect(onSelect).toHaveBeenCalledWith(D.promiseItems[1].key);
    const detail = screen.getByTestId("promise-detail");
    expect(within(detail).getByText("Then")).toBeInTheDocument();
    fireEvent.click(within(detail).getByRole("button", { name: /Record/ }));
    expect(onOpenRecord).toHaveBeenCalledWith(sel.recordId);
    expect(
      screen.getByRole("heading", {
        name: `${nf(D.promiseTotals.open)} scenarios are not covered by a test.`,
      }),
    ).toBeInTheDocument();
  });

  it("draws one mosaic field per scenario and opens the record", () => {
    const onOpenRecord = jest.fn();
    render(<PromisesPage {...base} view="mosaic" items={[]} onOpenRecord={onOpenRecord} />);
    const mosaic = screen.getByTestId("promise-mosaic");
    const first = within(mosaic).getAllByRole("button")[0];
    fireEvent.click(first);
    expect(onOpenRecord).toHaveBeenCalledWith(D.promiseRecords[0].id);
  });

  it("puts open promises first, grouped by record, and shows the reader as a sheet on mobile", () => {
    const onSelect = jest.fn();
    const item = { ...D.openPromises[0], state: "deviation" as const, tests: [] };
    render(
      <PromisesPage
        {...base}
        view="open"
        totals={{ ...base.totals, proven: 3 }}
        mobile
        items={[item, ...D.openPromises.slice(1, 5)]}
        selected={item}
        onSelect={onSelect}
      />,
    );
    const openFirst = screen.getByTestId("promise-open-first");
    expect(within(openFirst).getByText("Below: 3 scenarios with a test.")).toBeInTheDocument();
    expect(screen.getAllByText("≠ Deviation").length).toBeGreaterThan(0);
    const sheet = screen.getByRole("dialog", { name: "Scenario" });
    expect(within(sheet).getByText("This scenario has no test.")).toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole("button", { name: "Close" }));
    expect(onSelect).toHaveBeenCalledWith(null);
  });

  it("offers nearest records when the filter finds nothing", () => {
    const onReset = jest.fn();
    const onOpenRecord = jest.fn();
    render(
      <PromisesPage
        {...base}
        totals={{ ...D.promiseTotals, open: 0 }}
        view="list"
        state="filtered-empty"
        query="xyz"
        items={[]}
        suggestions={["a/b/c"]}
        onReset={onReset}
        onOpenRecord={onOpenRecord}
      />,
    );
    expect(screen.getByText(/No matches for “xyz”/)).toBeInTheDocument();
    fireEvent.click(
      within(screen.getByTestId("promise-suggestions")).getByRole("button", { name: "c" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Reset filters" }));
    expect(onOpenRecord).toHaveBeenCalledWith("a/b/c");
    expect(onReset).toHaveBeenCalled();
    expect(
      screen.getByRole("heading", { name: "Every scenario is covered by a test." }),
    ).toBeInTheDocument();
  });
});

describe("KnowledgePage", () => {
  const props = {
    slots: D.KNOW_SLOTS,
    rows: D.knowledgeRows.slice(0, 10),
    totals: D.knowledgeTotals,
    openPerSlot: D.knowledgeOpenPerSlot,
    page: 1,
    pageSize: 10,
    total: D.knowledgeRows.length,
  };

  it("shows the matrix and lets an open slot be answered", () => {
    const onAnswer = jest.fn();
    render(<KnowledgePage {...props} view="matrix" onAnswer={onAnswer} />);
    const matrix = screen.getByTestId("knowledge-matrix");
    expect(within(matrix).getAllByRole("columnheader")).toHaveLength(6);
    const open = within(matrix).getAllByRole("button", { name: /: answer / })[0];
    fireEvent.click(open);
    expect(onAnswer).toHaveBeenCalled();
  });

  it("lists open questions per slot and switches slots", () => {
    const onSlot = jest.fn();
    const onAnswer = jest.fn();
    render(
      <KnowledgePage
        {...props}
        rows={D.knowledgeRows}
        view="open"
        slot={0}
        onSlot={onSlot}
        onAnswer={onAnswer}
        totals={{ ...props.totals, open: 0 }}
      />,
    );
    fireEvent.click(screen.getByRole("tab", { name: /Getting started/ }));
    expect(onSlot).toHaveBeenCalledWith(2);
    const answer = screen.getAllByRole("button", { name: "Answer" });
    expect(answer.length).toBe(D.knowledgeRows.filter((r) => r.slots[0] == null).length);
    fireEvent.click(answer[0]);
    expect(onAnswer.mock.calls[0][1]).toBe(0);
  });
});

describe("OperationsPage and ProvenancePage", () => {
  it("groups observation entries by record and shows the empty step", () => {
    const onLearn = jest.fn();
    const { rerender } = render(
      <OperationsPage state="ready" entries={D.opsEntries} records={219} />,
    );
    expect(screen.getByText("p95 ≤ 400 ms")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /One record carries/ })).toBeInTheDocument();
    rerender(
      <OperationsPage
        state="ready"
        entries={[...D.opsEntries, { ...D.opsEntries[0], key: "z", recordId: "x/y/z" }]}
        records={219}
      />,
    );
    expect(screen.getByRole("heading", { name: /2 records carry/ })).toBeInTheDocument();
    rerender(<OperationsPage state="empty" entries={[]} records={219} onLearn={onLearn} />);
    fireEvent.click(screen.getByRole("button", { name: "Add block" }));
    expect(onLearn).toHaveBeenCalled();
  });

  it("shows teams and the creation calendar with a picked day", () => {
    const onPickDay = jest.fn();
    const onTeam = jest.fn();
    const props = {
      teams: D.provenanceTeams,
      unowned: 3,
      days: D.provenanceDays,
      range: D.provenanceRange,
      months: D.provenanceMonths,
      undated: 1,
    };
    const { rerender } = render(<ProvenancePage {...props} view="team" onTeam={onTeam} />);
    fireEvent.click(screen.getByRole("button", { name: D.provenanceTeams[0].name }));
    expect(onTeam).toHaveBeenCalledWith(D.provenanceTeams[0].id);
    expect(screen.getByText("Without team")).toBeInTheDocument();
    const big = {
      date: "2026-08-01",
      count: 20,
      ids: Array.from({ length: 20 }, (_, i) => `a/b/r${i}`),
    };
    rerender(
      <ProvenancePage
        {...props}
        unowned={0}
        view="calendar"
        selectedDay={big}
        onPickDay={onPickDay}
      />,
    );
    expect(
      within(screen.getByTestId("provenance-day")).getByText("20 records created"),
    ).toBeInTheDocument();
    expect(screen.getByText("+6 more")).toBeInTheDocument();
    rerender(<ProvenancePage {...props} view="calendar" selectedDay={null} />);
    expect(
      within(screen.getByTestId("provenance-day")).getByText("First record"),
    ).toBeInTheDocument();
  });
});

describe("TaxonomyPage and CalibrationPage", () => {
  it("expands a domain in the tree and selects a capability", () => {
    const onToggle = jest.fn();
    const onSelect = jest.fn();
    render(
      <TaxonomyPage
        view="tree"
        domains={D.taxonomy}
        expanded={[D.taxonomy[0].id]}
        selected={D.taxonomy[0].capabilities[0].id}
        onToggle={onToggle}
        onSelect={onSelect}
      />,
    );
    const tree = screen.getByRole("tree", { name: "Taxonomy" });
    fireEvent.click(within(tree).getByRole("button", { name: `Expand ${D.taxonomy[1].title}` }));
    expect(onToggle).toHaveBeenCalledWith(D.taxonomy[1].id);
    fireEvent.click(within(tree).getByRole("button", { name: `Collapse ${D.taxonomy[0].title}` }));
    fireEvent.click(within(tree).getByText(D.taxonomy[0].capabilities[0].title));
    expect(onSelect).toHaveBeenCalledWith(D.taxonomy[0].capabilities[0].id);
  });

  it("draws the sunburst with a detail for a domain or a capability", () => {
    const onOpen = jest.fn();
    const empty = [
      {
        ...D.taxonomy[0],
        capabilities: [{ id: "x/y", title: "Empty", records: 0, proven: 0, scenarios: 0 }],
      },
    ];
    const { rerender } = render(
      <TaxonomyPage
        view="sun"
        domains={D.taxonomy}
        expanded={[]}
        selected={D.taxonomy[0].id}
        onOpenOverview={onOpen}
      />,
    );
    fireEvent.click(
      within(screen.getByTestId("taxonomy-detail")).getByRole("button", {
        name: /Open overview/,
      }),
    );
    expect(onOpen).toHaveBeenCalledWith(D.taxonomy[0].id);
    rerender(<TaxonomyPage view="sun" mobile domains={empty} expanded={[]} selected="x/y" />);
    expect(
      within(screen.getByTestId("taxonomy-detail")).getByText("Capability"),
    ).toBeInTheDocument();
    rerender(<TaxonomyPage view="sun" domains={empty} expanded={[]} />);
    expect(screen.getByText("1 capability without a record.")).toBeInTheDocument();
  });

  it("draws one band per metric and jumps to the outliers", () => {
    const onMetric = jest.fn();
    const onView = jest.fn();
    render(
      <CalibrationPage
        view="bands"
        metrics={D.calibration}
        outliers={D.outliers}
        onMetric={onMetric}
        onView={onView}
      />,
    );
    expect(screen.getAllByRole("img").length).toBe(D.calibration.length);
    fireEvent.click(screen.getAllByRole("button", { name: /below/ })[0]);
    expect(onMetric).toHaveBeenCalledWith(D.calibration[0].key);
    expect(onView).toHaveBeenCalledWith("outliers");
  });

  it("lists outliers of the chosen metric", () => {
    const onOpen = jest.fn();
    const off = { ...D.calibration[0], median: 50 };
    const { rerender } = render(
      <CalibrationPage
        view="outliers"
        metrics={[off, ...D.calibration.slice(1)]}
        outliers={D.outliers}
        onOpenRecord={onOpen}
      />,
    );
    const table = screen.getByRole("grid", { name: "Outliers" });
    fireEvent.click(within(table).getAllByRole("row")[1]);
    expect(onOpen).toHaveBeenCalledWith(D.outliers[0].id);
    rerender(
      <CalibrationPage
        view="outliers"
        metrics={D.calibration}
        outliers={[]}
        metric={D.calibration[2].key}
      />,
    );
    expect(screen.getByText("No outliers in this metric.")).toBeInTheDocument();
  });
});

describe("Evidence pages", () => {
  const testProps = {
    kinds: D.testKinds,
    runners: D.testRunners,
    files: D.testFiles.slice(0, 30),
    page: 3,
    pageSize: 25,
    total: D.testFiles.length,
  };

  it("shows the pyramid with runners, the file tree and the sortable table", () => {
    const onKind = jest.fn();
    const onToggle = jest.fn();
    const onSort = jest.fn();
    const onOpenFile = jest.fn();
    const dir = D.testFiles[0].path.split("/").slice(0, -1).join("/");
    const { rerender } = render(
      <TestsPage {...testProps} view="pyramid" kind="Unit" onKind={onKind} />,
    );
    fireEvent.click(screen.getByRole("button", { name: /^E2E/ }));
    expect(onKind).toHaveBeenCalledWith("E2E");
    expect(screen.getByText(D.testRunners[0].id)).toBeInTheDocument();
    rerender(
      <TestsPage
        {...testProps}
        view="file-tree"
        expanded={[dir]}
        onToggle={onToggle}
        onOpenFile={onOpenFile}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${dir}/`) }));
    expect(onToggle).toHaveBeenCalledWith(dir);
    fireEvent.click(
      screen.getByRole("button", {
        name: new RegExp(D.testFiles[0].path.split("/").pop() as string),
      }),
    );
    expect(onOpenFile).toHaveBeenCalledWith(D.testFiles[0].path);
    rerender(
      <TestsPage
        {...testProps}
        view="table"
        sort={{ key: "promises", dir: "desc" }}
        onSort={onSort}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Scenarios/ }));
    expect(onSort).toHaveBeenCalledWith("promises");
    expect(screen.getByRole("button", { name: "Page 3" })).toHaveAttribute("aria-current", "page");
    rerender(<TestsPage {...testProps} kinds={[]} files={[]} view="pyramid" />);
    expect(screen.getByRole("heading", { name: /0 tests/ })).toBeInTheDocument();
  });

  it("protocols deviations, confirmed or not, and says when there are none", () => {
    const { rerender } = render(
      <DeviationsPage state="ready" items={D.deviations} promises={100} />,
    );
    expect(screen.getByText("not confirmed")).toBeInTheDocument();
    expect(screen.getByText(D.deviations[0].then)).toBeInTheDocument();
    rerender(<DeviationsPage state="empty" items={[]} promises={100} />);
    expect(
      screen.getByRole("heading", { name: "There are no scenarios with deviations." }),
    ).toBeInTheDocument();
  });

  it("groups drift by record and along time", () => {
    const onReview = jest.fn();
    const items = [
      { recordId: "a/b/c", path: "x/y.go", changedAt: "2026-11-12T10:00:00Z" },
      { recordId: "a/b/c", path: "x/z.go", changedAt: "2026-11-11T10:00:00Z" },
      { recordId: "a/b/d", path: "q.go", changedAt: "2026-11-01T10:00:00Z" },
    ];
    const { rerender } = render(
      <DriftPage
        view="record"
        state="ready"
        items={items}
        now="2026-11-12T12:00:00Z"
        onReview={onReview}
      />,
    );
    fireEvent.click(screen.getAllByRole("button", { name: "Reconcile" })[0]);
    expect(onReview).toHaveBeenCalledWith("a/b/c");
    expect(screen.getByText("yesterday")).toBeInTheDocument();
    rerender(<DriftPage view="timeline" state="ready" items={items} now="2026-11-12T12:00:00Z" />);
    expect(
      within(screen.getByTestId("drift-timeline")).getAllByRole("listitem").length,
    ).toBeGreaterThan(3);
    rerender(<DriftPage view="record" state="empty" items={[]} now="2026-11-12T12:00:00Z" />);
    expect(screen.getByText("No drift")).toBeInTheDocument();
    rerender(
      <DriftPage
        view="record"
        state="empty"
        items={[]}
        measured={false}
        now="2026-11-12T12:00:00Z"
      />,
    );
    // Nothing was compared: neither "No drift" nor a calm sentence.
    expect(screen.queryByText("No drift")).not.toBeInTheDocument();
    expect(screen.getAllByText("Drift not measured").length).toBeGreaterThan(0);
    const t = germanText();
    expect(ageWord(ageDays("2026-11-12", "2026-11-12"), t)).toBe("today");
    expect(ageWord(1, t)).toBe("yesterday");
    expect(ageWord(4, t)).toBe("4 days ago");
  });

  it("draws the drift mark beside the figure when the record total is known", () => {
    const items = [
      { recordId: "a/b/c", path: "x/y.go", changedAt: "2026-11-12T10:00:00Z" },
      { recordId: "a/b/d", path: "q.go", changedAt: "2026-11-01T10:00:00Z" },
    ];
    const now = "2026-11-12T12:00:00Z";
    const { rerender } = render(
      <DriftPage view="record" state="ready" items={items} now={now} recordTotal={8} />,
    );
    expect(screen.getByRole("img", { name: /^Drift: 25\s*% of records$/ })).toHaveAttribute(
      "data-offset",
      "6",
    );
    rerender(<DriftPage view="record" state="empty" items={[]} now={now} recordTotal={8} />);
    expect(screen.getByRole("img", { name: "No drift" })).toHaveAttribute("data-offset", "0");
    rerender(<DriftPage view="record" state="ready" items={items} now={now} />);
    expect(screen.queryByTestId("logo-mark")).toBeNull();
  });

  it("shows fixes along time and by domain", () => {
    const onDomain = jest.fn();
    const onOpenRecord = jest.fn();
    const many = {
      ...D.fixes[0],
      sha: "zzz",
      records: ["a/b/1", "a/b/2", "a/b/3", "a/b/4"],
      scope: null,
    };
    const { rerender } = render(
      <FixedPage view="timeline" commits={[many, ...D.fixes]} onOpenRecord={onOpenRecord} />,
    );
    expect(screen.getAllByText("+1").length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "1" }));
    expect(onOpenRecord).toHaveBeenCalledWith("a/b/1");
    rerender(<FixedPage view="domain" commits={D.fixes} onDomain={onDomain} />);
    fireEvent.click(
      within(screen.getByRole("list", { name: "Fixes per area" })).getAllByRole("button")[0],
    );
    expect(onDomain).toHaveBeenCalled();
    rerender(<FixedPage view="timeline" commits={[]} />);
    expect(screen.getByText(/last —/)).toBeInTheDocument();
  });
});

describe("Code pages", () => {
  const anchorProps = {
    dirs: D.anchorDirs,
    roles: D.anchorRoles,
    rows: D.anchorRows.slice(0, 20),
    page: 1,
    pageSize: 20,
    total: D.anchorRows.length,
    query: "",
  };

  it("maps directories by anchor count and shows the picked one", () => {
    const onDir = jest.fn();
    const onRole = jest.fn();
    const { rerender } = render(
      <AnchorsPage
        {...anchorProps}
        view="treemap"
        selectedDir={D.anchorDirs[0].path}
        onDir={onDir}
        onRole={onRole}
      />,
    );
    expect(
      within(screen.getByTestId("anchor-dir")).getByText(`${D.anchorDirs[0].path}/`),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: `${D.anchorDirs[1].path}: ${D.anchorDirs[1].anchors}` }),
    );
    expect(onDir).toHaveBeenCalledWith(D.anchorDirs[1].path);
    fireEvent.click(screen.getByRole("button", { name: /^primary:/ }));
    expect(onRole).toHaveBeenCalledWith("primary");
    rerender(<AnchorsPage {...anchorProps} view="treemap" mobile />);
    expect(screen.queryByTestId("anchor-dir")).not.toBeInTheDocument();
  });

  it("lists anchors in a sortable table", () => {
    const onSort = jest.fn();
    render(
      <AnchorsPage
        {...anchorProps}
        view="table"
        sort={{ key: "path", dir: "asc" }}
        onSort={onSort}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Role/ }));
    expect(onSort).toHaveBeenCalledWith("role");
    expect(within(screen.getByRole("table", { name: "Anchors" })).getAllByRole("row")).toHaveLength(
      21,
    );
  });

  it("shows the coverage tree with unmeasured shares and the largest gaps", () => {
    const onToggle = jest.fn();
    const onOpenFile = jest.fn();
    const { rerender } = render(
      <FilesPage
        view="tree"
        scan={D.fileScan}
        tree={D.fileTree}
        expanded={[D.fileTree[0].path]}
        gaps={D.fileGaps}
        onToggle={onToggle}
      />,
    );
    const tree = screen.getByTestId("files-tree");
    fireEvent.click(within(tree).getAllByRole("button")[0]);
    expect(onToggle).toHaveBeenCalledWith(D.fileTree[0].path);
    expect(within(tree).getAllByTitle("not measured").length).toBeGreaterThan(0);
    rerender(
      <FilesPage
        view="gaps"
        scan={D.fileScan}
        tree={[]}
        expanded={[]}
        gaps={D.fileGaps}
        onOpenFile={onOpenFile}
      />,
    );
    fireEvent.click(within(screen.getByTestId("files-gaps")).getAllByRole("button")[0]);
    expect(onOpenFile).toHaveBeenCalledWith(D.fileGaps[0].path);
    rerender(
      <FilesPage
        view="gaps"
        scan={{ files: 0, anchored: 0, unanchored: 0, loc: 0 }}
        tree={[]}
        expanded={[]}
        gaps={[]}
      />,
    );
    expect(screen.getByRole("heading", { name: /— of the files read/ })).toBeInTheDocument();
  });

  it("ranks a gap of unmeasured size last and names it as not measured", () => {
    const gap = (path: string, loc: number | null) => ({
      path,
      loc,
      dir: "src",
      dirAnchoredPct: 50,
    });
    render(
      <FilesPage
        view="gaps"
        scan={D.fileScan}
        tree={[]}
        expanded={[]}
        gaps={[gap("src/unmeasured.ts", null), gap("src/small.ts", 10), gap("src/large.ts", 900)]}
      />,
    );
    const rows = within(screen.getByTestId("files-gaps")).getAllByRole("listitem");
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent("large.ts");
    expect(rows[1]).toHaveTextContent("small.ts");
    expect(rows[2]).toHaveTextContent("unmeasured.ts");
    const unmeasured = within(rows[2]).getByTestId("file-gap-loc-unmeasured");
    expect(unmeasured).toHaveTextContent("— · not measured");
    expect(within(rows[0]).getByText("900 lines")).toBeInTheDocument();
  });

  it("lists rules with their records and offers the first one when empty", () => {
    const onSelect = jest.fn();
    const onCreate = jest.fn();
    const { rerender } = render(
      <RulesPage
        state="ready"
        items={D.rules}
        records={219}
        selected={D.rules[0].id}
        onSelect={onSelect}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: D.rules[1].title }));
    expect(onSelect).toHaveBeenCalledWith(D.rules[1].id);
    expect(screen.getAllByText("kept").length).toBeGreaterThan(0);
    rerender(
      <RulesPage state="ready" items={D.rules.filter((r) => !r.violations)} records={219} />,
    );
    expect(screen.getByText("No rule is violated.")).toBeInTheDocument();
    rerender(<RulesPage state="empty" items={[]} records={219} onCreate={onCreate} />);
    fireEvent.click(screen.getByRole("button", { name: "Add the first rule" }));
    expect(onCreate).toHaveBeenCalled();
    // One next step, never the same action twice.
    expect(screen.queryByRole("button", { name: "Add rule" })).not.toBeInTheDocument();
  });
});

describe("GlossaryPage", () => {
  const terms = D.glossary40;
  const base = {
    terms,
    letters: D.lettersOf(terms),
    query: "",
    page: 1,
    pageSize: 50,
    total: terms.length,
    categories: D.glossaryCategories,
  };

  it("groups terms A–Z and filters by letter and category", () => {
    const onLetter = jest.fn();
    const onCategory = jest.fn();
    const onOpen = jest.fn();
    render(
      <GlossaryPage
        {...base}
        state="ready"
        letter="A"
        onLetter={onLetter}
        onCategory={onCategory}
        onOpen={onOpen}
      />,
    );
    expect(screen.getByRole("button", { name: "Q: 0 terms" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: /^A: / }));
    expect(onLetter).toHaveBeenCalledWith(null);
    fireEvent.click(screen.getByRole("button", { name: /^B: / }));
    expect(onLetter).toHaveBeenCalledWith("B");
    fireEvent.click(screen.getByRole("button", { name: "Verification" }));
    fireEvent.click(screen.getByRole("button", { name: "All" }));
    expect(onCategory.mock.calls).toEqual([["Verification"], [null]]);
    fireEvent.click(
      within(screen.getByRole("region", { name: "Letter A" })).getAllByRole("button")[0],
    );
    expect(onOpen).toHaveBeenCalled();
  });

  it("opens a term with records, occurrences and history", () => {
    const onClose = jest.fn();
    const onOpen = jest.fn();
    render(
      <GlossaryPage
        {...base}
        state="ready"
        mode="term"
        detail={D.termDetail}
        onClose={onClose}
        onOpen={onOpen}
      />,
    );
    const detail = screen.getByTestId("term-detail");
    expect(within(detail).getByRole("heading", { name: "Drift" })).toBeInTheDocument();
    fireEvent.click(within(detail).getByRole("button", { name: "Anchor" }));
    expect(onOpen).toHaveBeenCalledWith("Anchor");
    fireEvent.click(within(detail).getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalled();
  });

  it("docks the term card beside the list although the glossary is no kind page", () => {
    // jsdom lays nothing out: the rendered card is tied to the rules that place it.
    const css = readFileSync(join(__dirname, "..", "styles", "contents.css"), "utf8");
    const rule = (sel: string) =>
      new RegExp(`\\n${sel.replace(/\./g, "\\.")} \\{([^}]*)\\}`).exec(css)?.[1] ?? "";
    render(<GlossaryPage {...base} state="ready" mode="term" detail={D.termDetail} />);
    const card = screen.getByTestId("term-detail").closest("aside");
    expect(card).toHaveClass("t-c-kind__aside");
    expect(card?.closest(".t-c-kind")).toBeNull();
    expect(rule(".t-c-kind__aside")).toMatch(/position: sticky;/);
    // `.t-c-kind` sets --atlas-contents-cover; without a fallback the offset is invalid here.
    expect(rule(".t-c-kind__aside")).toMatch(
      /top: calc\(var\(--atlas-contents-cover, var\(--t-layout-chrome-height\)\)/,
    );
  });

  it("validates a proposal and submits it", () => {
    const onSubmit = jest.fn();
    const onChange = jest.fn();
    const values = {
      term: "Record",
      definition: "short",
      category: "",
      aliases: "",
      records: ["a/b/c"],
    };
    const t = germanText();
    const errors = validateProposal(values, ["Record"], t);
    expect(errors).toEqual({
      term: "“Record” is already in the glossary.",
      definition: expect.any(String),
      category: expect.any(String),
    });
    expect(
      validateProposal({ ...values, term: " ", definition: "x".repeat(300), category: "a" }, [], t),
    ).toEqual({ term: "A term is missing.", definition: "At most 280 characters." });
    expect(
      validateProposal(
        { ...values, term: "New", definition: "x".repeat(30), category: "a" },
        [],
        t,
      ),
    ).toEqual({});
    const proposal: ProposalState = {
      values,
      errors: { ...errors, records: "At least one record." },
      status: "failed",
      failure: "Branch already exists.",
    };
    render(
      <GlossaryPage
        {...base}
        state="ready"
        mode="propose"
        proposal={proposal}
        onSubmit={onSubmit}
        onProposalChange={onChange}
      />,
    );
    const form = screen.getByRole("form", { name: "Propose a term" });
    expect(within(form).getByText("“Record” is already in the glossary.")).toBeInTheDocument();
    expect(within(form).getByRole("alert")).toHaveTextContent("Branch already exists.");
    fireEvent.change(within(form).getByLabelText("Term"), { target: { value: "New" } });
    fireEvent.change(within(form).getByLabelText("Definition"), {
      target: { value: "lang genug" },
    });
    fireEvent.click(within(form).getByRole("combobox", { name: "Category" }));
    fireEvent.click(screen.getByRole("option", { name: "Verification" }));
    fireEvent.change(within(form).getByLabelText("Synonyms"), { target: { value: "a, b" } });
    fireEvent.click(within(form).getByRole("button", { name: "Remove" }));
    expect(onChange.mock.calls.map((c) => Object.keys(c[0])[0])).toEqual([
      "term",
      "definition",
      "category",
      "aliases",
      "records",
    ]);
    fireEvent.click(within(form).getByRole("button", { name: /Propose again/ }));
    expect(onSubmit).toHaveBeenCalled();
  });

  it("disables the form while sending and reports the pull request once sent", () => {
    const values = {
      term: "New",
      definition: "x".repeat(30),
      category: "a",
      aliases: "",
      records: [],
    };
    const { rerender } = render(
      <GlossaryPage
        {...base}
        state="ready"
        mode="propose"
        mobile
        proposal={{ values, errors: {}, status: "sending" }}
      />,
    );
    expect(screen.getByRole("button", { name: "Proposing …" })).toBeDisabled();
    expect(screen.getByText("none")).toBeInTheDocument();
    rerender(
      <GlossaryPage
        {...base}
        state="ready"
        proposal={{
          values,
          errors: {},
          status: "sent",
          result: { branch: "glossary/new", pr: "PR #1" },
        }}
      />,
    );
    expect(screen.getByRole("status")).toHaveTextContent("PR #1");
    const onClose = jest.fn();
    rerender(
      <GlossaryPage
        {...base}
        state="ready"
        mode="term"
        mobile
        detail={D.termDetail}
        onClose={onClose}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "‹ Glossary" }));
    expect(onClose).toHaveBeenCalled();
  });

  it("paginates many terms and has empty and loading forms", () => {
    const onPage = jest.fn();
    const onPropose = jest.fn();
    const many: GlossaryTerm[] = D.glossary300;
    const { rerender } = render(
      <GlossaryPage
        {...base}
        terms={many.slice(0, 25)}
        total={300}
        pageSize={25}
        letters={D.lettersOf(many)}
        state="ready"
        onPage={onPage}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Page 12" }));
    expect(onPage).toHaveBeenCalledWith(12);
    expect(screen.getByText(/25 on this page/)).toBeInTheDocument();
    rerender(<GlossaryPage {...base} terms={[]} total={0} state="empty" onPropose={onPropose} />);
    fireEvent.click(screen.getByRole("button", { name: "Propose the first term" }));
    expect(onPropose).toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Propose a term" })).not.toBeInTheDocument();
    rerender(<GlossaryPage {...base} state="loading" />);
    expect(screen.getByRole("heading", { name: /Reading/ })).toBeInTheDocument();
  });
});

describe("story kit", () => {
  it("renders a page inside the screen frame for desktop and mobile", () => {
    const d = desk("contents", "State", (m) => <p>{m ? "mobile" : "desktop"}</p>);
    const m = mob("contents", "State", (x) => <p>{x ? "mobile" : "desktop"}</p>);
    expect(m.name).toBe("State · Mobile");
    render(
      <>
        {d.render()}
        {/** i18n-spacing: joined */}
        {m.render()}
      </>,
    );
    expect(screen.getByText("desktop")).toBeInTheDocument();
    expect(screen.getByText("mobile")).toBeInTheDocument();
  });
});

void noop;

describe("review fixes", () => {
  it("renders inline Markdown as code and never shows backticks", () => {
    const { container } = render(
      <p>
        <InlineMd text="An `@facet:` comment with *emphasis* and **weight**." />
      </p>,
    );
    expect(container.querySelector("code")?.textContent).toBe("@facet:");
    expect(container.textContent).toBe("An @facet: comment with emphasis and weight.");
    expect(stripMd("a `b` *c*")).toBe("a b c");
  });

  it("labels scenario steps in English Gherkin", () => {
    render(<Gwt text={"Given a\nWhen b\nThen c"} />);
    for (const k of ["Given", "When", "Then"]) expect(screen.getByText(k)).toBeInTheDocument();
    expect(screen.queryByText(germanLabel("Given"))).not.toBeInTheDocument();
  });

  it("gives every glossary term its own definition and no letter-suffixed filler", () => {
    const defs = D.glossary300.map((t) => t.definition);
    expect(new Set(defs).size).toBe(defs.length);
    expect(D.glossary300.some((t) => / [A-Z]$/.test(t.term))).toBe(false);
  });

  it("takes promise totals from the summary and says when the list is a subset", () => {
    expect(D.promiseTotals.total).toBe(SUMMARY.scenarios);
    expect(D.promiseTotals.open).toBe(SUMMARY.open);
    expect(D.promiseTotals.listedOpen).toBeLessThanOrEqual(SUMMARY.open);
    render(
      <PromisesPage
        view="list"
        totals={D.promiseTotals}
        items={D.promiseItems.slice(0, 3)}
        records={[]}
        page={1}
        pageSize={3}
        total={D.promiseTotals.listed}
        query=""
        facets={[]}
      />,
    );
    expect(
      screen.getByText(
        `${SUMMARY.provenPct}% of scenarios in ${D.promiseTotals.records} records are covered by a test.`,
        { exact: false },
      ),
    ).toBeInTheDocument();
    expect(screen.getByTestId("promise-subset")).toHaveTextContent(nf(D.promiseTotals.listed));
  });

  it("offers a next step in the empty deviation and drift states", () => {
    const onOpenPromises = jest.fn();
    const onRecheck = jest.fn();
    const { rerender } = render(
      <DeviationsPage state="empty" items={[]} promises={1} onOpenPromises={onOpenPromises} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "View scenarios" }));
    expect(onOpenPromises).toHaveBeenCalled();
    rerender(
      <DriftPage
        view="record"
        state="empty"
        items={[]}
        now="2026-11-12T12:00:00Z"
        onRecheck={onRecheck}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Compare again" }));
    expect(onRecheck).toHaveBeenCalled();
  });

  it("colours each sunburst domain differently and labels arcs that fit", () => {
    const { container } = render(
      <Sunburst
        label="S"
        size={400}
        nodes={[
          {
            key: "a",
            label: "Alpha",
            value: 3,
            children: [{ key: "a1", label: "One", value: 3 }],
          },
          { key: "b", label: "Beta", value: 3 },
        ]}
      />,
    );
    const fills = [...container.querySelectorAll("path")].map((p) => p.getAttribute("fill"));
    expect(fills[0]).not.toBe(fills[2]);
    expect(screen.getByText("Alpha", { selector: "text" })).toBeInTheDocument();
    expect(screen.getByText("One", { selector: "text" })).toBeInTheDocument();
  });

  it("never sets two month labels into the same weeks of the calendar", () => {
    const { container } = render(
      <CalendarHeatmap label="K" days={[]} from="2026-07-26" to="2026-09-10" />,
    );
    const months = [...container.querySelectorAll("text")].map((t) => t.textContent);
    expect(months).not.toContain("Jul");
    expect(months).toContain("Aug");
    const wide = render(<CalendarHeatmap label="K2" days={[]} from="2026-07-02" to="2026-08-20" />);
    expect([...wide.container.querySelectorAll("text")].map((t) => t.textContent)).toContain("Jul");
  });

  it("frames tablet stories", () => {
    const story = tab("contents", "X", () => <p>Tablet-Content</p>);
    expect(story.name).toBe("X · Tablet");
    expect(story.globals.viewport.value).toBe("tablet");
    render(<>{story.render()}</>);
    expect(screen.getByText("Tablet-Content")).toBeInTheDocument();
  });
});

describe("English", () => {
  it("renders the hub and the promises page in English without a provider", () => {
    const { unmount } = renderInEnglish(
      <ContentsHub state="ready" kinds={D.contentKinds} headline={D.hubHeadline} />,
    );
    expect(screen.getByRole("region", { name: "Tests and findings" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Context" })).toBeInTheDocument();
    expect(
      within(screen.getByTestId("kind-glossary")).getByTitle("not measured"),
    ).toBeInTheDocument();
    unmount();

    const sel = D.promiseItems.find((i) => i.tests.length) ?? D.promiseItems[0];
    renderInEnglish(
      <PromisesPage
        totals={D.promiseTotals}
        records={D.promiseRecords}
        page={1}
        pageSize={25}
        total={D.promiseItems.length}
        query=""
        facets={[]}
        view="list"
        items={D.promiseItems.slice(0, 25)}
        selected={sel}
      />,
    );
    expect(screen.getByRole("list", { name: "Scenarios" })).toBeInTheDocument();
    expect(
      screen.getByRole("heading", {
        name: `${nf(D.promiseTotals.open)} scenarios are not covered by a test.`,
      }),
    ).toBeInTheDocument();
    const detail = screen.getByTestId("promise-detail");
    expect(within(detail).getByText("Given")).toBeInTheDocument();
    expect(within(detail).getByText("Then")).toBeInTheDocument();
    expect(within(detail).getByRole("button", { name: /^Record / })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /Open first/ })).toBeInTheDocument();
  });

  it("speaks English ages and formats figures with English separators", () => {
    renderInEnglish(
      <DriftPage view="record" state="empty" items={[]} now="2026-11-12T12:00:00Z" />,
    );
    expect(screen.getByText("No drift")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Compare again" })).toBeInTheDocument();
    const english = createText("en").t;
    expect(ageWord(0, english)).toBe("today");
    expect(ageWord(3, english)).toBe("3 days ago");
    renderInEnglish(<MiniStat label="x" value={12345} />);
    expect(screen.getByText("12,345")).toBeInTheDocument();
  });
});

describe("unmeasured scan, rule and deviation facts", () => {
  it("shows unmeasured scan numbers as dashes and keeps the anchored count", () => {
    renderInEnglish(
      <FilesPage
        view="gaps"
        scan={{ files: null, anchored: 12, unanchored: null, loc: null }}
        tree={[]}
        expanded={[]}
        gaps={[]}
      />,
    );
    const page = screen.getByTestId("files-page");
    expect(screen.getByTestId("files-total-unmeasured")).toHaveTextContent("—");
    expect(screen.getByTestId("files-total-unmeasured")).toHaveAttribute("title", "not measured");
    expect(page).toHaveTextContent("— files without an anchor · — lines read");
    expect(screen.getByRole("heading", { name: /— of the files read/ })).toBeInTheDocument();
    expect(page).not.toHaveTextContent("0 files without");
  });

  it("does not call unchecked rules kept, and leaves the violation sum open", () => {
    const items = D.rules.map((r, i) => ({ ...r, violations: i === 0 ? null : 0 }));
    renderInEnglish(<RulesPage state="ready" items={items} records={219} />);
    const page = screen.getByTestId("rules-page");
    expect(screen.getByTestId("rule-violations-unmeasured")).toHaveTextContent("— · not measured");
    expect(page).toHaveTextContent("Violations not measured.");
    expect(page).not.toHaveTextContent("No rule is violated.");
    const sum = within(page).getByText("Violations").closest("div");
    expect(sum).toHaveTextContent("—");
  });

  it("still names violations when another rule was not checked", () => {
    const items = D.rules.map((r, i) => ({ ...r, violations: i === 0 ? null : i === 1 ? 2 : 0 }));
    renderInEnglish(<RulesPage state="ready" items={items} records={219} />);
    expect(screen.getByTestId("rules-page")).toHaveTextContent("1 rule has violation.");
  });

  it("shows an unknown deviation date as a dash", () => {
    renderInEnglish(
      <DeviationsPage
        state="ready"
        items={[{ ...D.deviations[0], since: null }, D.deviations[1]]}
        promises={100}
      />,
    );
    const since = screen.getByTestId("deviation-since-unmeasured");
    expect(since).toHaveTextContent("since —");
    expect(since).toHaveAttribute("title", "not measured");
    expect(screen.getByText(`since ${D.deviations[1].since}`)).toBeInTheDocument();
  });
});

describe("answer cards, fix details, pins and the calibration statement", () => {
  const kprops = {
    slots: D.KNOW_SLOTS,
    rows: D.knowledgeRows.slice(0, 10),
    totals: D.knowledgeTotals,
    openPerSlot: D.knowledgeOpenPerSlot,
    page: 1,
    pageSize: 10,
    total: D.knowledgeRows.length,
  };

  it("opens a filled matrix answer as a card with its question and whole answer, and Esc closes it", () => {
    const row = kprops.rows.find((r) => r.slots[0] != null)!;
    const whole = `${row.slots[0]} — and the rest of the answer the matrix does not show.`;
    const rows = kprops.rows.map((r) =>
      r === row ? { ...r, answers: [whole, ...r.slots.slice(1)] } : r,
    );
    const onOpenRecord = jest.fn();
    render(
      <KnowledgePage
        {...kprops}
        rows={rows}
        questions={["What should you know first?", "b", "c", "d", "e"]}
        view="matrix"
        onOpenRecord={onOpenRecord}
      />,
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    const cell = screen.getByRole("button", {
      name: `${short(row.id)}: ${D.KNOW_SLOTS[0]}, show the answer`,
    });
    // A keyboard reader: the cell has focus when it opens the card.
    cell.focus();
    fireEvent.click(cell);
    const card = screen.getByRole("dialog", { name: "What should you know first?" });
    expect(
      within(card).getByRole("heading", { name: "What should you know first?" }),
    ).toBeVisible();
    expect(within(card).getByText(whole)).toBeInTheDocument();
    expect(within(card).getByText(row.id)).toBeInTheDocument();
    // The focus moves into the card and comes back to the cell after Esc.
    expect(card).toContainElement(document.activeElement as HTMLElement);
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(cell).toHaveFocus();

    fireEvent.click(cell);
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "Open record" }),
    );
    expect(onOpenRecord).toHaveBeenCalledWith(row.id);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("keeps the matrix head docked under the view bar, with no row showing between them", () => {
    // jsdom lays nothing out: the rendered head is tied to the rules that place it.
    const css = readFileSync(join(__dirname, "..", "styles", "contents.css"), "utf8");
    const rule = (sel: string) =>
      new RegExp(`\\n${sel.replace(/\./g, "\\.")} \\{([^}]*)\\}`).exec(css)?.[1] ?? "";
    render(<KnowledgePage {...kprops} view="matrix" />);
    const matrix = screen.getByTestId("knowledge-matrix");
    const head = within(matrix).getAllByRole("row")[0];
    // The precondition: the head is the row of column headers, styled by these rules.
    expect(within(head).getAllByRole("columnheader")).toHaveLength(kprops.slots.length + 1);
    expect(matrix).toHaveClass("t-c-kmatrix");
    expect(head).toHaveClass("t-c-kmatrix__row--head");
    expect(rule(".t-c-kmatrix__row--head")).toMatch(/position: sticky;/);
    expect(rule(".t-c-kmatrix__row--head")).toMatch(/top: var\(--atlas-contents-cover/);
    // Hidden overflow makes the matrix its head's scroll box, and the top offset
    // then pushes the head down into the rows.
    expect(rule(".t-c-kmatrix")).toMatch(/overflow: clip;/);
    expect(rule(".t-c-kmatrix")).not.toMatch(/overflow: (hidden|auto|scroll)/);
    // The bar the head docks under is solid to its lower edge.
    expect(rule(".t-c-kind__bar")).toMatch(/background: var\(--t-bg-ground\);/);
    expect(rule(".t-c-kind__bar")).not.toMatch(/transparent/);
  });

  it("shows a fix by its short hash, copies the full one, and opens its details", () => {
    const sha = "32061fd166034ff1bf10125ed354d269c7cd8daf";
    const fix = {
      ...D.fixes[0],
      sha,
      subject: "facet lint honours the exclude file",
      files: ["internal/ui/corpus.go"],
      recordedBy: "git-history",
    };
    const unreported = { ...D.fixes[1], sha: "b2da4e67bf3200000000", files: null };
    const onCopy = jest.fn();
    render(<FixedPage view="timeline" commits={[fix, unreported]} onCopy={onCopy} />);
    const row = screen.getByTestId(`fix-${sha}`);
    expect(within(row).getByText("32061fd")).toHaveAttribute("title", sha);
    expect(within(row).queryByText(sha)).not.toBeInTheDocument();
    fireEvent.click(within(row).getByRole("button", { name: "Copy full hash" }));
    expect(onCopy).toHaveBeenCalledWith(sha);

    fireEvent.click(within(row).getByRole("button", { name: /facet lint honours/ }));
    const card = screen.getByRole("dialog");
    expect(within(card).getByText(sha)).toBeInTheDocument();
    expect(within(card).getByText("internal/ui/corpus.go")).toBeInTheDocument();
    expect(within(card).getByText("git-history")).toBeInTheDocument();
    fireEvent.click(within(card).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    const other = screen.getByTestId(`fix-${unreported.sha}`);
    fireEvent.click(
      within(other).getByRole("button", { name: new RegExp(unreported.subject.slice(0, 12)) }),
    );
    const facts = within(screen.getByRole("dialog"));
    expect(facts.getByText("Files").nextElementSibling).toHaveTextContent("— not measured");
  });

  it("pins and unpins a kind, and the glossary has no pin", () => {
    const onPin = jest.fn();
    render(
      <ContentsHub
        state="ready"
        kinds={D.contentKinds}
        headline={D.hubHeadline}
        pinned={["knowledge"]}
        onPin={onPin}
      />,
    );
    const knowledge = screen.getByTestId("pin-knowledge");
    expect(knowledge).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("pin-promises")).toHaveAttribute("aria-pressed", "false");
    expect(knowledge).toHaveAccessibleName(/Pin .* to the menu/);
    fireEvent.click(knowledge);
    fireEvent.click(screen.getByTestId("pin-promises"));
    expect(onPin.mock.calls).toEqual([
      ["knowledge", false],
      ["promises", true],
    ]);
    expect(screen.queryByTestId("pin-glossary")).not.toBeInTheDocument();
  });

  it("explains how to read the band and middle value", () => {
    render(<CalibrationPage view="bands" metrics={D.calibration} outliers={D.outliers} />);
    const lead = screen.getByRole("heading", { level: 1 }).nextElementSibling!;
    expect(lead).toHaveTextContent(
      "A band shows the typical range FACET gives for each metric. The middle value divides the measurements, in order, into two halves.",
    );
  });
});
