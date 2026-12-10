import { act, screen, within, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderInEnglish as render, renderInGerman } from "../testing";
import { germanLabel } from "@/i18n/testing-labels.spec-support";
import { ProductPage } from "./ProductPage";
import { emptyReason, layoutMarks, leadName, markRadius, placeNames } from "./ReachChart";
import type { DomainView, FeatureView } from "./model";
import { REACH_THRESHOLD, median, reachModel, reachOf } from "./reach";

const DOMAINS: DomainView[] = ["core", "edge"].map((id) => ({
  id,
  title: id === "core" ? "Core" : "Edge",
  purpose: "",
  cls: "",
  team: "",
  capabilities: [{ id: "cap", title: "Cap", purpose: "", cls: "" }],
}));

/** A feature with the given dependencies and test files per scenario. */
function feature(
  id: string,
  dependsOn: string[] = [],
  scenarioTestFiles: number[] = [2],
  extra: Partial<FeatureView> = {},
): FeatureView {
  return {
    id: `core/cap/${id}`,
    slug: id,
    domain: "core",
    capability: "cap",
    summary: "",
    type: "feature",
    lifecycle: "active",
    owner: null,
    createdAt: null,
    scenarios: scenarioTestFiles.length,
    proven: 0,
    anchors: 0,
    tests: 0,
    drift: 0,
    knowledgeOpen: 0,
    dependsOn: dependsOn.map((d) => `core/cap/${d}`),
    scenarioTestFiles,
    ...extra,
  };
}

/** `count` leaf features that each depend directly on `on`. */
const dependents = (prefix: string, on: string, count: number, files = [2]) =>
  Array.from({ length: count }, (_, i) => feature(`${prefix}${i}`, [on], files));

describe("reach", () => {
  it("counts every feature that depends on one through a chain, not only direct ones", () => {
    // c → b → a: a carries b and c, b carries c, c carries nobody.
    const r = reachOf([feature("a"), feature("b", ["a"]), feature("c", ["b"])]);
    expect(r.get("core/cap/a")).toBe(2);
    expect(r.get("core/cap/b")).toBe(1);
    expect(r.get("core/cap/c")).toBe(0);
  });

  it("counts a dependent reached on two paths once and never the feature itself", () => {
    // d depends on b and c, both depend on a; a and b form a cycle.
    const r = reachOf([
      feature("a", ["b"]),
      feature("b", ["a"]),
      feature("c", ["a"]),
      feature("d", ["b", "c"]),
    ]);
    expect(r.get("core/cap/a")).toBe(3);
    expect(r.get("core/cap/b")).toBe(3);
  });

  it("ignores a dependency on an id that is not in the list", () => {
    const r = reachOf([feature("a", ["gone"])]);
    expect(r.get("core/cap/a")).toBe(0);
    expect(r.has("core/cap/gone")).toBe(false);
  });

  it("takes the middle value, or the mean of the two middle values", () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([])).toBeNull();
  });
});

describe("thin-coverage zone", () => {
  it("holds a feature at the reach threshold with a net below the median, and not one just under it", () => {
    const features = [
      feature("wide", [], [1]),
      feature("narrow", [], [1]),
      ...dependents("w", "wide", REACH_THRESHOLD, [3]),
      ...dependents("n", "narrow", REACH_THRESHOLD - 1, [3]),
    ];
    const m = reachModel(features);
    // Premises: the reaches sit on either side of the threshold and both nets below the median.
    const by = (id: string) => m.points.find((p) => p.feature.id === `core/cap/${id}`)!;
    expect(by("wide").reach).toBe(10);
    expect(by("narrow").reach).toBe(9);
    expect(m.median).toBe(3);
    expect(m.thinCoverage.map((p) => p.feature.slug)).toEqual(["wide"]);
  });

  it("leaves out a feature whose net equals the median", () => {
    // Nets 1, 2, 2, 2, …: the median is 2, so the hub with net 2 is on the line, not below it.
    const features = [
      feature("hub", [], [2]),
      feature("thin", [], [1]),
      ...dependents("h", "hub", 10, [2]),
      ...dependents("t", "thin", 10, [2]),
    ];
    const m = reachModel(features);
    expect(m.median).toBe(2);
    expect(m.points.find((p) => p.feature.slug === "hub")!.reach).toBe(10);
    expect(m.thinCoverage.map((p) => p.feature.slug)).toEqual(["thin"]);
  });

  it("averages the test files of a feature's scenarios as its net", () => {
    const m = reachModel([feature("a", [], [0, 1, 2, 5])]);
    expect(m.points[0].net).toBe(2);
  });

  it("plots no feature without scenarios and no assumption", () => {
    const m = reachModel([
      feature("a"),
      feature("empty", [], []),
      feature("guess", ["a"], [1], { type: "assumption" }),
      feature("b", ["guess"]),
    ]);
    expect(m.points.map((p) => [p.feature.slug, p.reach])).toEqual([
      ["a", 0],
      ["b", 0],
    ]);
    expect(m.withoutScenarios).toBe(1);
  });

  it("keeps the median at zero from opening a thin-coverage zone", () => {
    // Most nets are 0, so the median is 0 and no net can lie below it.
    const features = [feature("hub", [], [0]), ...dependents("d", "hub", 12, [0])];
    const m = reachModel(features);
    expect(m.median).toBe(0);
    expect(m.points.find((p) => p.feature.slug === "hub")!.reach).toBe(12);
    expect(m.thinCoverage).toEqual([]);
  });

  it("puts the highest reach first and breaks a tie by thinner net, then by id", () => {
    const features = [
      feature("zeta", [], [1]),
      feature("alpha", [], [1]),
      feature("beta", [], [0]),
      feature("shorter", [], [0]),
      ...dependents("z", "zeta", 12, [4]),
      ...dependents("a", "alpha", 12, [4]),
      ...dependents("b", "beta", 12, [4]),
      ...dependents("s", "shorter", 11, [4]),
    ];
    const m = reachModel(features);
    expect(m.thinCoverage.map((p) => [p.feature.slug, p.reach])).toEqual([
      ["beta", 12],
      ["alpha", 12],
      ["zeta", 12],
      ["shorter", 11],
    ]);
  });
});

/** Three hubs in the thin-coverage zone over a chain, one well-tested hub outside it. */
function hubs(): FeatureView[] {
  return [
    // root ← mid ← 10 leaves: root reaches 11 through mid, mid reaches 10.
    feature("root", [], [1], { drift: 2, fixCount: 1 }),
    feature("mid", ["root"], [1]),
    feature("solid", [], [5]),
    ...dependents("l", "mid", 10, [3]),
    ...dependents("s", "solid", 10, [3]),
    { ...feature("other", [], [3]), domain: "edge" },
  ];
}

describe("lead name", () => {
  it("uses the short name unless another thin-coverage feature shares it", () => {
    const m = reachModel(hubs());
    expect(leadName(m.thinCoverage)).toBe("root");
    const twin = { ...m.thinCoverage[1], feature: { ...m.thinCoverage[1].feature, slug: "root" } };
    expect(leadName([m.thinCoverage[0], twin])).toBe("core/cap/root");
  });
});

describe("thin-coverage names", () => {
  it("moves a name down until it clears the names placed before it", () => {
    // Premise: both dots sit on one spot, so their first places coincide.
    const [a, b, c] = placeNames(
      [
        { id: "a", slug: "alpha", at: [100, 100] },
        { id: "b", slug: "bravo", at: [100, 100] },
        { id: "c", slug: "far", at: [400, 100] },
      ],
      900,
    );
    expect(a).toMatchObject({ x: 110, y: 118, anchor: "start", moved: false });
    expect(b).toMatchObject({ x: 110, y: 135, moved: true });
    expect(c).toMatchObject({ y: 118, moved: false });
  });

  it("runs a name to the left of its dot near the right edge", () => {
    const [n] = placeNames([{ id: "a", slug: "plugin-context", at: [880, 50] }], 900);
    expect(n).toMatchObject({ x: 870, anchor: "end" });
  });
});

describe("ReachChart on the product page", () => {
  it("names how many features are in the thin-coverage zone and the one leading it", () => {
    render(<ProductPage domains={DOMAINS} features={hubs()} view="reach" />);
    expect(screen.getByTestId("reach-headline")).toHaveTextContent(
      "2 features carry 10 or more others and have fewer test files per scenario than the median, led by root",
    );
    expect(screen.getByTestId("reach-x-axis")).toHaveTextContent("Reach (dependent features)");
    expect(screen.getByText("Net (test files per scenario)")).toBeInTheDocument();
    const list = within(screen.getByTestId("reach-thin-coverage-list"));
    const rows = list.getAllByRole("listitem");
    expect(rows.map((r) => r.getAttribute("data-testid"))).toEqual([
      "reach-thin-coverage-core/cap/root",
      "reach-thin-coverage-core/cap/mid",
    ]);
    expect(rows[0]).toHaveTextContent("core/cap/root");
    expect(rows[0]).toHaveTextContent("Reach 11 · test files per scenario: 1");
    // The thin-coverage dots are marked, the well-tested hub's is not.
    expect(screen.getByTestId("reach-dot-core/cap/root")).toHaveAttribute(
      "data-thin-coverage",
      "true",
    );
    expect(screen.getByTestId("reach-dot-core/cap/solid")).not.toHaveAttribute(
      "data-thin-coverage",
    );
  });

  it("words the headline in German", () => {
    renderInGerman(<ProductPage domains={DOMAINS} features={hubs()} view="reach" />);
    const expected = germanLabel(
      "{{count}} features carry {{threshold}} or more others and have fewer test files per scenario than the median, led by {{lead}}",
    )
      .replace("{{count}}", "2")
      .replace("{{threshold}}", "10")
      .replace("{{lead}}", "root");
    // Premise: the German catalogue has its own wording, not a copy of the English one.
    expect(expected).not.toContain("led by");
    expect(screen.getByTestId("reach-headline")).toHaveTextContent(expected);
  });

  it("says so when no feature is in the thin-coverage zone", () => {
    render(<ProductPage domains={DOMAINS} features={[feature("a"), feature("b")]} view="reach" />);
    expect(screen.getByTestId("reach-headline")).toHaveTextContent(
      "No feature carries 10 or more others with fewer test files per scenario than the median",
    );
    expect(screen.queryByTestId("reach-thin-coverage-list")).not.toBeInTheDocument();
    expect(screen.getByTestId("reach-empty-reason")).toHaveTextContent(
      "No feature depends on another feature. Every feature carries 0 others.",
    );
  });

  it("counts the reach of a hub without scenarios when it explains an empty zone", () => {
    // The hub carries twelve others but has no scenario, so it is not plotted.
    const features = [feature("hub", [], []), ...dependents("l", "hub", 12, [1])];
    render(<ProductPage domains={DOMAINS} features={features} view="reach" />);
    expect(screen.queryByTestId("reach-dot-core/cap/hub")).not.toBeInTheDocument();
    expect(screen.getByTestId("reach-empty-reason")).toHaveTextContent(
      "Every feature that carries 10 or more others has no scenarios and is not plotted.",
    );
  });

  it("names the widest reach when no feature carries enough others", () => {
    const features = [feature("hub", [], [1]), ...dependents("l", "hub", 3, [1])];
    render(<ProductPage domains={DOMAINS} features={features} view="reach" />);
    expect(screen.getByTestId("reach-empty-reason")).toHaveTextContent(
      "No feature carries 10 or more others yet; the widest reach is 3.",
    );
  });

  it("says when a median of zero leaves no room below it", () => {
    const features = [feature("hub", [], [1]), ...dependents("l", "hub", 10, [0])];
    render(<ProductPage domains={DOMAINS} features={features} view="reach" />);
    expect(screen.getByTestId("reach-empty-reason")).toHaveTextContent(
      "At least half the features have no test file for their scenarios. The median is 0; no feature lies below it.",
    );
    expect(screen.queryByTestId("reach-thin-coverage")).not.toBeInTheDocument();
  });

  it("explains an empty zone when every wide-reaching feature has at least the median", () => {
    const features = [feature("hub", [], [5]), ...dependents("l", "hub", 10, [1])];
    render(<ProductPage domains={DOMAINS} features={features} view="reach" />);
    expect(screen.getByTestId("reach-empty-reason")).toHaveTextContent(
      "The only feature that carries 10 or more others has at least as many test files per scenario as the median (1).",
    );
  });

  it("measures its box when points arrive after an empty first render", () => {
    const observed: Element[] = [];
    const original = (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
    const width = jest.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(390);
    (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
      observe(el: Element) {
        observed.push(el);
      }
      disconnect() {}
    };
    try {
      const { rerender } = render(
        <ProductPage domains={DOMAINS} features={[feature("a", [], [])]} view="reach" />,
      );
      expect(screen.queryByTestId("reach-chart")).not.toBeInTheDocument();
      rerender(<ProductPage domains={DOMAINS} features={hubs()} view="reach" />);
      expect(observed).toHaveLength(1);
      expect(screen.getByTestId("reach-chart")).toHaveAttribute("width", "390");
    } finally {
      width.mockRestore();
      (globalThis as { ResizeObserver?: unknown }).ResizeObserver = original;
    }
  });

  it("shows no chart when no feature has scenarios", () => {
    render(<ProductPage domains={DOMAINS} features={[feature("a", [], [])]} view="reach" />);
    expect(screen.getByTestId("reach-unmeasured")).toHaveTextContent("No feature with scenarios");
    expect(screen.queryByTestId("reach-chart")).not.toBeInTheDocument();
  });

  it("opens a record from the thin-coverage list and from a dot", async () => {
    const open = jest.fn();
    render(<ProductPage domains={DOMAINS} features={hubs()} view="reach" onOpenRecord={open} />);
    const row = screen.getByTestId("reach-thin-coverage-core/cap/mid");
    await userEvent.click(within(row).getByRole("button"));
    expect(open).toHaveBeenLastCalledWith("core/cap/mid");
    fireEvent.click(screen.getByTestId("reach-dot-core/cap/solid"));
    expect(open).toHaveBeenLastCalledWith("core/cap/solid");
  });

  it("shows id, reach and net of a focused thin-coverage dot and opens it with Enter", async () => {
    const open = jest.fn();
    render(<ProductPage domains={DOMAINS} features={hubs()} view="reach" onOpenRecord={open} />);
    const dot = screen.getByRole("link", {
      name: "core/cap/root: reach 11, test files per scenario: 1",
    });
    expect(dot).toHaveAttribute("data-testid", "reach-dot-core/cap/root");
    expect(dot).toHaveAttribute("tabindex", "0");
    act(() => dot.focus());
    expect(screen.getByTestId("reach-tip")).toHaveTextContent("core/cap/root");
    expect(screen.getByTestId("reach-tip")).toHaveTextContent(
      "Reach 11 · test files per scenario: 1",
    );
    // The tip is not announced on every hover; the link's name carries the same values.
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    await userEvent.keyboard(" ");
    expect(open).not.toHaveBeenCalled();
    await userEvent.keyboard("{Enter}");
    expect(open).toHaveBeenCalledWith("core/cap/root");
    act(() => dot.blur());
    expect(screen.queryByTestId("reach-tip")).not.toBeInTheDocument();
    // A dot outside the thin-coverage zone answers the pointer.
    fireEvent.pointerEnter(screen.getByTestId("reach-dot-core/cap/solid"));
    expect(screen.getByTestId("reach-tip")).toHaveTextContent("core/cap/solid");
  });

  it("rings a drifted feature only when drift was measured", () => {
    const { unmount } = render(
      <ProductPage domains={DOMAINS} features={hubs()} view="reach" driftMeasured />,
    );
    expect(screen.getByTestId("reach-drift-core/cap/root")).toBeInTheDocument();
    expect(screen.queryByTestId("reach-drift-core/cap/mid")).not.toBeInTheDocument();
    expect(screen.getByTestId("reach-legend")).toHaveTextContent("Drift");
    unmount();
    render(<ProductPage domains={DOMAINS} features={hubs()} view="reach" />);
    // Premise: the feature still carries drift; only the measurement is missing.
    expect(hubs()[0].drift).toBe(2);
    expect(screen.queryByTestId("reach-drift-core/cap/root")).not.toBeInTheDocument();
    expect(screen.getByTestId("reach-legend")).not.toHaveTextContent("Drift");
  });

  it("counts only taxonomy features that exist at the slider's date", () => {
    const dated = hubs().map((f) => ({
      ...f,
      fixCommits: f.fixCount ? [{ commit: "abc1234", date: "2026-06-01" }] : undefined,
      createdAt: f.slug === "root" || f.slug === "mid" ? "2026-01-01" : "2026-06-01",
    }));
    // A dependent outside the taxonomy carries nothing.
    const stray = { ...feature("stray", ["root"], [1]), domain: "elsewhere" };
    const time = { dates: ["2026-01-01", "2026-06-01"], index: 1 };
    const { unmount } = render(
      <ProductPage domains={DOMAINS} features={[...dated, stray]} view="reach" time={time} />,
    );
    // Premise: today root carries mid and its ten leaves, and not the stray one.
    expect(screen.getByTestId("reach-thin-coverage-core/cap/root")).toHaveTextContent("Reach 11");
    // Today the repair dated 2026-06-01 counts.
    expect(screen.getByTestId("reach-fix-core/cap/root")).toBeInTheDocument();
    unmount();
    render(
      <ProductPage
        domains={DOMAINS}
        features={[...dated, stray]}
        view="reach"
        time={{ ...time, index: 0 }}
        driftMeasured
      />,
    );
    const root = screen.getByTestId("reach-dot-core/cap/root");
    expect(root).not.toHaveAttribute("data-thin-coverage");
    fireEvent.pointerEnter(root);
    expect(screen.getByTestId("reach-tip")).toHaveTextContent(
      "Reach 1 · test files per scenario: 1",
    );
    // Drift is today's value; a repair made after the slider's date is not shown yet.
    expect(screen.getByTestId("reach-drift-core/cap/root")).toBeInTheDocument();
    expect(screen.queryByTestId("reach-fix-core/cap/root")).not.toBeInTheDocument();
  });

  it("leaves out a dependent whose domain only records use", () => {
    const stray = { ...feature("stray", ["root"], [1]), domain: "elsewhere" };
    const undeclared: DomainView = {
      ...DOMAINS[0],
      id: "elsewhere",
      title: "elsewhere",
      declared: false,
    };
    render(
      <ProductPage domains={[...DOMAINS, undeclared]} features={[...hubs(), stray]} view="reach" />,
    );
    expect(screen.getByTestId("reach-thin-coverage-core/cap/root")).toHaveTextContent("Reach 11");
    expect(screen.queryByTestId("reach-dot-core/cap/stray")).not.toBeInTheDocument();
  });

  it("makes only thin-coverage dots links and keyboard stops", () => {
    render(<ProductPage domains={DOMAINS} features={hubs()} view="reach" />);
    expect(screen.getAllByRole("link").map((l) => l.getAttribute("data-testid"))).toEqual(
      expect.arrayContaining(["reach-dot-core/cap/mid", "reach-dot-core/cap/root"]),
    );
    const outside = screen.getByTestId("reach-dot-core/cap/solid");
    expect(outside).not.toHaveAttribute("role");
    expect(outside).not.toHaveAttribute("tabindex");
    expect(outside).toHaveAttribute("aria-hidden", "true");
  });

  it("shows the defect diamond in the legend only when a dot carries one", () => {
    const none = hubs().map((f) => ({ ...f, fixCount: 0 }));
    render(<ProductPage domains={DOMAINS} features={none} view="reach" />);
    expect(screen.getByTestId("reach-legend")).not.toHaveTextContent("Repaired defects");
    expect(screen.queryByTestId("reach-fix-core/cap/root")).not.toBeInTheDocument();
  });

  it("marks repaired defects with a diamond only where the register counts some", () => {
    render(<ProductPage domains={DOMAINS} features={hubs()} view="reach" />);
    expect(screen.getByTestId("reach-fix-core/cap/root")).toBeInTheDocument();
    expect(screen.queryByTestId("reach-fix-core/cap/mid")).not.toBeInTheDocument();
    expect(screen.getByTestId("reach-legend")).toHaveTextContent("Repaired defects");
  });

  it("names the domains in the legend and counts features left out for lack of scenarios", () => {
    render(
      <ProductPage
        domains={DOMAINS}
        features={[...hubs(), feature("empty", [], [])]}
        view="reach"
      />,
    );
    const legend = screen.getByTestId("reach-legend");
    expect(legend).toHaveTextContent("Core");
    expect(legend).toHaveTextContent("Edge");
    expect(screen.getByTestId("reach-without-scenarios")).toHaveTextContent("1 without scenarios");
  });

  it("offers the reach view in the product page's view switch", async () => {
    const onView = jest.fn();
    const props = { domains: DOMAINS, features: hubs(), onView, storeyLens: "fixes" as const };
    const { rerender } = render(<ProductPage {...props} view="treemap" />);
    expect(screen.getByTestId("storey-lens")).toBeInTheDocument();
    const views = within(screen.getByRole("radiogroup", { name: "View" }));
    await userEvent.click(views.getByRole("radio", { name: "Reach" }));
    expect(onView).toHaveBeenLastCalledWith("reach");
    rerender(<ProductPage {...props} view="reach" />);
    expect(screen.getByTestId("reach-chart")).toBeInTheDocument();
    expect(screen.queryByTestId("storey-lens")).not.toBeInTheDocument();
    await userEvent.click(views.getByRole("radio", { name: "List" }));
    expect(onView).toHaveBeenLastCalledWith("list");
  });
});

describe("empty thin-coverage zone", () => {
  it("names the reason the zone holds no feature", () => {
    expect(emptyReason(reachModel([feature("a"), feature("b")]))).toEqual({
      kind: "no-dependencies",
    });
    expect(emptyReason(reachModel([feature("hub"), ...dependents("l", "hub", 3)]))).toEqual({
      kind: "no-wide-reach",
      max: 3,
    });
    expect(
      emptyReason(reachModel([feature("hub", [], [1]), ...dependents("l", "hub", 10, [0])])),
    ).toEqual({ kind: "median-zero" });
    expect(
      emptyReason(reachModel([feature("hub", [], []), ...dependents("l", "hub", 12, [1])])),
    ).toEqual({ kind: "wide-reach-without-scenarios" });
    expect(emptyReason(reachModel(hubs()))).toBeNull();
  });
});

describe("stacked marks", () => {
  const x = (r: number) => 100 + r * 100;
  const y = (n: number) => 500 - n * 100;
  const room = () => ({ left: 30, right: 30 });

  it("draws features with the same reach and net as one mark that carries their count", () => {
    const m = reachModel([
      feature("a", [], [1]),
      feature("b", [], [1]),
      feature("c", [], [1]),
      feature("d", [], [2]),
    ]);
    const marks = layoutMarks(m.points, x, y, room);
    expect(marks.map((k) => k.points.map((p) => p.feature.slug))).toEqual([["a", "b", "c"], ["d"]]);
    expect(marks[0].r).toBe(markRadius(3));
    expect(markRadius(3)).toBeGreaterThan(markRadius(1));
  });

  it("moves overlapping marks of one reach sideways and keeps the larger one in its place", () => {
    // The single feature comes first in the input; the stack of three still keeps its place.
    const m = reachModel([
      feature("single", [], [1, 0.9]),
      feature("a", [], [1]),
      feature("b", [], [1]),
      feature("c", [], [1]),
    ]);
    const marks = layoutMarks(m.points, x, y, room);
    const stack = marks.find((k) => k.points.length === 3)!;
    const single = marks.find((k) => k.points.length === 1)!;
    expect(stack.r).toBeGreaterThan(single.r);
    expect([stack.x, stack.y]).toEqual([100, y(1)]);
    // Net 1 and 0.95 lie 5 px apart; the single dot moves aside until they no longer touch.
    expect(single.y).toBe(y(0.95));
    expect(single.x).not.toBe(100);
    expect(Math.hypot(single.x - stack.x, single.y - stack.y)).toBeGreaterThanOrEqual(
      stack.r + single.r + 1,
    );
    expect(Math.abs(single.x - 100)).toBeLessThanOrEqual(30);
  });

  it("keeps thin-coverage features as single marks, because each is a link", () => {
    const m = reachModel(hubs());
    const marks = layoutMarks(m.points, x, y, room);
    for (const p of m.thinCoverage)
      expect(marks.find((k) => k.points.includes(p))?.points).toHaveLength(1);
  });

  it("shows the count on a stacked mark and lists its features on hover", () => {
    render(<ProductPage domains={DOMAINS} features={hubs()} view="reach" />);
    // The 20 leaves of mid and solid and the edge feature share reach 0 and net 3.
    const stack = screen.getByTestId("reach-stack-core/cap/l0");
    expect(stack).toHaveTextContent("21");
    expect(screen.getByTestId("reach-legend-stack")).toHaveTextContent(
      "Features with the same reach and net",
    );
    fireEvent.pointerEnter(stack);
    const tip = screen.getByTestId("reach-tip");
    expect(tip).toHaveTextContent("21 features with the same reach and net");
    expect(tip).toHaveTextContent("Reach 0 · test files per scenario: 3");
    expect(tip).toHaveTextContent("core/cap/l0");
    expect(tip).toHaveTextContent("16 more");
  });
});
