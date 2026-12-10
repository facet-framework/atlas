/** The dependency matrix on the Product page: who depends on whom across a
 * team or domain boundary, read from the rendered table. */

import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import de from "../../i18n/locales/de.json";
import { renderInEnglish as render, renderInGerman } from "../testing";
import { DependencyMatrix } from "./DependencyMatrix";
import { ProductPage } from "./ProductPage";
import { boundaryFigures, dependencyEdges, dependencyMatrix } from "./dependencies";
import type { DomainView, FeatureView } from "./model";

function feature(
  id: string,
  owner: string | null,
  dependsOn: string[] = [],
  createdAt = "2026-01-01",
): FeatureView {
  const [domain, capability] = id.split("/");
  return {
    id,
    slug: id.split("/").pop()!,
    domain,
    capability,
    summary: "",
    type: "feature",
    lifecycle: "active",
    owner,
    createdAt,
    scenarios: 1,
    proven: 1,
    anchors: 1,
    tests: 1,
    drift: 0,
    knowledgeOpen: 0,
    dependsOn,
  };
}

/** The taxonomy puts billing before auth. That order differs from the id
 * order (auth, billing) and from the title order (Identity, Payments), so only
 * an implementation following the taxonomy passes. */
const DOMAINS: DomainView[] = [
  { id: "billing", title: "Payments", purpose: "", cls: "", team: "", capabilities: [] },
  { id: "auth", title: "Identity", purpose: "", cls: "", team: "", capabilities: [] },
];

/** Two teams and a record without one; an edge inside a team, edges across
 * teams, a self-dependency, a repeated id and an id outside the registry.
 * Three edges cross from billing into auth but reach only two providers.
 * Refund is the only record created on the later date. */
const FEATURES: FeatureView[] = [
  feature("auth/login/sign-in", "core"),
  feature("auth/login/session", "core", ["auth/login/sign-in", "auth/login/session"]),
  feature("billing/pay/checkout", "payments", [
    "auth/login/session",
    "auth/login/sign-in",
    "other/elsewhere/missing",
    "auth/login/session",
  ]),
  feature("billing/pay/invoice", null, ["billing/pay/checkout"]),
  feature("billing/pay/refund", "payments", ["auth/login/sign-in"], "2026-02-01"),
];

const cell = (row: number, col: number) =>
  screen.getByTestId(`dependency-matrix-cell-${row}-${col}`);
const counts = (size: number) =>
  Array.from({ length: size }, (_, r) =>
    Array.from({ length: size }, (_, c) => cell(r, c).textContent),
  );
const listed = () =>
  within(screen.getByTestId("dependency-matrix-edges"))
    .getAllByRole("listitem")
    .map((li) => li.textContent);

describe("dependency matrix", () => {
  it("counts edges from the column team to the row team, inside and across", () => {
    // Premise: the fixture holds an edge inside a team and edges across teams.
    const edges = dependencyEdges(FEATURES);
    expect(edges.some((e) => e.dependent.owner === e.provider.owner)).toBe(true);
    expect(edges.some((e) => e.dependent.owner !== e.provider.owner)).toBe(true);

    render(<DependencyMatrix domains={DOMAINS} features={FEATURES} />);
    const rows = [0, 1, 2].map((i) => screen.getByTestId(`dependency-matrix-row-${i}`));
    const cols = [0, 1, 2].map((i) => screen.getByTestId(`dependency-matrix-col-${i}`));
    expect(rows.map((r) => r.textContent)).toEqual(["core", "payments", "No team"]);
    expect(cols.map((c) => c.textContent)).toEqual(["core", "payments", "No team"]);
    expect(counts(3)).toEqual([
      // core provides: one edge inside core, three from payments.
      ["1", "3", ""],
      // payments provides: one edge from the record without a team.
      ["", "", "1"],
      ["", "", ""],
    ]);
  });

  it("counts no self-dependency, no id outside the list and a repeated id once", () => {
    const [, session, checkout] = FEATURES;
    // Premise: session names itself; checkout names four ids, one twice and one unlisted.
    expect(session.dependsOn).toContain(session.id);
    expect(checkout.dependsOn).toHaveLength(4);
    expect(FEATURES.some((f) => f.id === "other/elsewhere/missing")).toBe(false);
    const edges = dependencyEdges(FEATURES);
    expect(edges.filter((e) => e.dependent === session).map((e) => e.provider.id)).toEqual([
      "auth/login/sign-in",
    ]);
    expect(edges.filter((e) => e.dependent === checkout).map((e) => e.provider.id)).toEqual([
      "auth/login/session",
      "auth/login/sign-in",
    ]);
  });

  it("counts dependencies on records outside the registry quietly, and only when there are some", () => {
    const { rerender } = render(<DependencyMatrix domains={DOMAINS} features={FEATURES} />);
    expect(screen.getByTestId("dependency-matrix-unlisted")).toHaveTextContent(
      "1 dependency points to records outside this registry",
    );
    rerender(
      <DependencyMatrix
        domains={DOMAINS}
        features={FEATURES}
        knownRecordIds={[...FEATURES.map((feature) => feature.id), "other/elsewhere/missing"]}
      />,
    );
    expect(cell(0, 1)).toHaveTextContent("3");
    expect(screen.queryByTestId("dependency-matrix-unlisted")).not.toBeInTheDocument();
  });

  it("puts a record without a team in its own last row and column", () => {
    // Premise: exactly one record has no team, and it depends on a payments record.
    expect(FEATURES.filter((f) => !f.owner).map((f) => f.id)).toEqual(["billing/pay/invoice"]);
    const m = dependencyMatrix(FEATURES, "team");
    expect(m.groups.map((g) => g.id)).toEqual(["core", "payments", null]);
    render(<DependencyMatrix domains={DOMAINS} features={FEATURES} />);
    expect(screen.getByTestId("dependency-matrix-row-2")).toHaveTextContent("No team");
    expect(cell(1, 2)).toHaveAccessibleName("No team depends on payments: 1");
    // Its edge is not counted for either team on the diagonal.
    expect(cell(1, 1).textContent).toBe("");
  });

  it("draws the diagonal muted, the boundary bold and scaled, and empty cells as no control", () => {
    render(<DependencyMatrix domains={DOMAINS} features={FEATURES} />);
    const inside = cell(0, 0);
    const largest = cell(0, 1);
    const smaller = cell(1, 2);
    expect(inside.tagName).toBe("BUTTON");
    expect(inside).toHaveAttribute("data-inside", "true");
    expect(inside.style.getPropertyValue("--atlas-depm-heat")).toBe("");
    expect(largest).not.toHaveAttribute("data-inside");
    // The largest off-diagonal cell (3) is the deepest; one edge is a third of it.
    expect(largest.style.getPropertyValue("--atlas-depm-heat")).toBe("80%");
    expect(smaller.style.getPropertyValue("--atlas-depm-heat")).toBe("39%");
    const empty = cell(2, 0);
    expect(empty.tagName).toBe("TD");
    expect(within(empty).queryByRole("button")).not.toBeInTheDocument();
    const table = screen.getByRole("table", { name: "Dependencies" });
    expect(within(table).getAllByRole("button")).toHaveLength(3);
  });

  it("names the cross-team edges and the features carried across domains", () => {
    // Premise: three edges cross from billing into auth, but reach two providers.
    const crossing = dependencyEdges(FEATURES).filter(
      (e) => e.dependent.domain !== e.provider.domain,
    );
    expect(crossing).toHaveLength(3);
    expect(new Set(crossing.map((e) => e.provider.id)).size).toBe(2);
    // Three edges from payments to core and one from the record without a team
    // to payments cross teams.
    expect(boundaryFigures(FEATURES)).toEqual({ acrossTeams: 4, carriedAcrossDomains: 2 });
    render(<DependencyMatrix domains={DOMAINS} features={FEATURES} />);
    expect(screen.getByTestId("dependency-matrix-headline")).toHaveTextContent(
      "4 dependencies run between teams, 2 features carry features of another domain",
    );
  });

  it("words the headline in German", () => {
    const text = de.ui["screens-frame"];
    const two = (key: keyof typeof text) => text[key].replace("{{count}}", "2");
    // Premise: the German catalogue words these differently from the English one.
    expect(text["dependencymatrix-domains"]).not.toBe("Domains");
    renderInGerman(<DependencyMatrix domains={DOMAINS} features={FEATURES.slice(0, 3)} />);
    // Sign-in, session and checkout: two cross-team edges, two carried features.
    expect(screen.getByTestId("dependency-matrix-headline")).toHaveTextContent(
      `${two("dependencymatrix-count-dependencies-run-between-teams-other")}, ${two(
        "dependencymatrix-count-features-carry-features-another-other",
      )}`,
    );
    expect(
      screen.getByRole("radio", { name: new RegExp(text["dependencymatrix-domains"]) }),
    ).toBeInTheDocument();
    expect(screen.getByRole("table")).toHaveTextContent(text["dependencymatrix-provides"]);
    expect(screen.getByRole("table")).toHaveTextContent(text["dependencymatrix-depends"]);
    expect(screen.getByTestId("dependency-matrix-headline")).not.toHaveTextContent("features");
  });

  it("regroups by domain with taxonomy titles in taxonomy order", async () => {
    const user = userEvent.setup();
    render(<DependencyMatrix domains={DOMAINS} features={FEATURES} />);
    expect(screen.getByTestId("dependency-matrix")).toHaveAttribute("data-axis", "team");
    await user.click(screen.getByRole("radio", { name: /Domains/ }));
    expect(screen.getByTestId("dependency-matrix")).toHaveAttribute("data-axis", "domain");
    expect([0, 1].map((i) => screen.getByTestId(`dependency-matrix-row-${i}`).textContent)).toEqual(
      ["Payments", "Identity"],
    );
    expect([0, 1].map((i) => screen.getByTestId(`dependency-matrix-col-${i}`).textContent)).toEqual(
      ["Payments", "Identity"],
    );
    expect(screen.queryByTestId("dependency-matrix-row-2")).not.toBeInTheDocument();
    // billing: invoice → checkout inside; auth: three from billing, session → sign-in inside.
    expect(counts(2)).toEqual([
      ["1", ""],
      ["3", "1"],
    ]);
    expect(cell(1, 0)).toHaveAccessibleName("Payments depends on Identity: 3");
  });

  it("lists exactly the cell's edges and opens a record from them", async () => {
    const user = userEvent.setup();
    const onOpenRecord = jest.fn();
    render(<DependencyMatrix domains={DOMAINS} features={FEATURES} onOpenRecord={onOpenRecord} />);
    expect(screen.queryByTestId("dependency-matrix-edges")).not.toBeInTheDocument();
    expect(cell(0, 1)).toHaveAttribute("aria-expanded", "false");
    await user.click(cell(0, 1));
    expect(listed()).toEqual([
      "billing/pay/checkout→depends onauth/login/session",
      "billing/pay/checkout→depends onauth/login/sign-in",
      "billing/pay/refund→depends onauth/login/sign-in",
    ]);
    const list = screen.getByTestId("dependency-matrix-edges");
    await user.click(within(list).getAllByRole("button", { name: "auth/login/sign-in" })[0]);
    expect(onOpenRecord).toHaveBeenCalledWith("auth/login/sign-in");
    await user.click(within(list).getByRole("button", { name: "billing/pay/refund" }));
    expect(onOpenRecord).toHaveBeenLastCalledWith("billing/pay/refund");
    // Another cell replaces the list; the same cell again closes it.
    await user.click(cell(1, 2));
    expect(listed()).toEqual(["billing/pay/invoice→depends onbilling/pay/checkout"]);
    await user.click(cell(1, 2));
    expect(screen.queryByTestId("dependency-matrix-edges")).not.toBeInTheDocument();
  });

  it("opens a cell with Enter, ties it to its list and names it for pointer and keyboard", async () => {
    const user = userEvent.setup();
    render(<DependencyMatrix domains={DOMAINS} features={FEATURES} />);
    const target = cell(0, 0);
    expect(target).toHaveAccessibleName("core depends on core: 1");
    expect(target).toHaveAttribute("title", "core depends on core: 1");
    expect(target).not.toHaveAttribute("aria-controls");
    target.focus();
    expect(target).toHaveFocus();
    await user.keyboard("{Enter}");
    const list = screen.getByTestId("dependency-matrix-edges");
    expect(target).toHaveAttribute("aria-expanded", "true");
    expect(list.id).not.toBe("");
    expect(target).toHaveAttribute("aria-controls", list.id);
    expect(list).toHaveAccessibleName("core depends on core: 1");
    expect(listed()).toEqual(["auth/login/session→depends onauth/login/sign-in"]);
  });

  it("scrolls the opened list into view, without motion when motion is reduced", async () => {
    const user = userEvent.setup();
    const scroll = jest.fn();
    const original = Element.prototype.scrollIntoView;
    const media = window.matchMedia;
    Element.prototype.scrollIntoView = scroll;
    try {
      const { unmount } = render(<DependencyMatrix domains={DOMAINS} features={FEATURES} />);
      expect(scroll).not.toHaveBeenCalled();
      await user.click(cell(0, 1));
      expect(scroll).toHaveBeenCalledTimes(1);
      expect(scroll.mock.contexts[0]).toBe(screen.getByTestId("dependency-matrix-edges"));
      expect(scroll).toHaveBeenLastCalledWith({ block: "nearest", behavior: "smooth" });
      unmount();
      window.matchMedia = ((query: string) => ({
        ...media(query),
        matches: query.includes("prefers-reduced-motion"),
      })) as typeof window.matchMedia;
      render(<DependencyMatrix domains={DOMAINS} features={FEATURES} />);
      await user.click(cell(0, 1));
      expect(scroll).toHaveBeenLastCalledWith({ block: "nearest", behavior: "auto" });
    } finally {
      Element.prototype.scrollIntoView = original;
      window.matchMedia = media;
    }
  });

  it("keeps the open pair when a group is added before it, and closes it when the pair vanishes", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<DependencyMatrix domains={DOMAINS} features={FEATURES} />);
    await user.click(cell(0, 1));
    const before = listed();
    // A team sorted first moves core and payments one place on.
    const admin = feature("auth/login/admin", "aaa", ["auth/login/sign-in"]);
    rerender(<DependencyMatrix domains={DOMAINS} features={[admin, ...FEATURES]} />);
    expect(screen.getByTestId("dependency-matrix-row-0")).toHaveTextContent("aaa");
    expect(cell(1, 2)).toHaveAccessibleName("payments depends on core: 3");
    expect(cell(1, 2)).toHaveAttribute("aria-expanded", "true");
    expect(cell(0, 1).textContent).toBe("");
    expect(listed()).toEqual(before);
    // Without payments the pair is gone, and so is the list.
    rerender(
      <DependencyMatrix
        domains={DOMAINS}
        features={FEATURES.filter((f) => f.owner !== "payments")}
      />,
    );
    expect(screen.queryByTestId("dependency-matrix-edges")).not.toBeInTheDocument();
    expect(screen.queryAllByRole("button", { expanded: true })).toHaveLength(0);
  });

  it("offers the dependencies view on the Product page", async () => {
    const user = userEvent.setup();
    const onView = jest.fn();
    const { unmount } = render(
      <ProductPage domains={DOMAINS} features={FEATURES} view="list" onView={onView} />,
    );
    expect(screen.queryByTestId("dependency-matrix")).not.toBeInTheDocument();
    await user.click(screen.getByRole("radio", { name: /Dependencies/ }));
    expect(onView).toHaveBeenCalledWith("dependencies");
    unmount();
    const onOpenRecord = jest.fn();
    render(
      <ProductPage
        domains={DOMAINS}
        features={FEATURES}
        view="dependencies"
        onOpenRecord={onOpenRecord}
      />,
    );
    expect(screen.getByTestId("product")).toHaveAttribute("data-view", "dependencies");
    await user.click(cell(1, 2));
    await user.click(screen.getByRole("button", { name: "billing/pay/invoice" }));
    expect(onOpenRecord).toHaveBeenCalledWith("billing/pay/invoice");
  });

  it("keeps every view option whole in a phone-wide window", async () => {
    const user = userEvent.setup();
    const onView = jest.fn();
    render(
      <ProductPage
        domains={DOMAINS}
        features={FEATURES}
        view="dependencies"
        mobile
        onView={onView}
      />,
    );
    // Five views do not fit one row of a phone: there they are a select.
    expect(screen.queryByRole("radiogroup", { name: "View" })).not.toBeInTheDocument();
    const views = screen.getByRole("combobox", { name: "View" });
    await user.click(views);
    expect(
      within(screen.getByRole("listbox", { name: "View" }))
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual(["City (Needs WebGL)", "Treemap", "Dependencies", "Reach", "List"]);
    await user.click(screen.getByRole("option", { name: "List" }));
    expect(onView).toHaveBeenCalledWith("list");
  });

  it("opens on domains and says plainly that every feature belongs to one team", async () => {
    const user = userEvent.setup();
    const oneTeam = FEATURES.map((f) => ({ ...f, owner: "core" }));
    // Premise: one team, but dependencies across domains.
    expect(new Set(oneTeam.map((f) => f.owner)).size).toBe(1);
    expect(boundaryFigures(oneTeam).carriedAcrossDomains).toBe(2);
    render(<DependencyMatrix domains={DOMAINS} features={oneTeam} />);
    expect(screen.getByTestId("dependency-matrix")).toHaveAttribute("data-axis", "domain");
    expect(screen.getByRole("radio", { name: /Domains/ })).toBeChecked();
    expect(screen.getByTestId("dependency-matrix-headline")).toHaveTextContent(
      /^2 features carry features of another domain$/,
    );
    expect(screen.getByTestId("dependency-matrix-row-0")).toHaveTextContent("Payments");
    await user.click(screen.getByRole("radio", { name: /Teams/ }));
    expect(screen.getByTestId("dependency-matrix-one-team")).toHaveTextContent(
      "All 5 features belong to one team, core.",
    );
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    await user.click(screen.getByRole("radio", { name: /Domains/ }));
    expect(screen.getByRole("table", { name: "Dependencies" })).toBeInTheDocument();
  });

  it("counts only the records the Product page shows at the slider's moment", () => {
    const dates = ["2026-01-01", "2026-02-01"];
    const features = FEATURES.map((f) =>
      f.id === "billing/pay/checkout"
        ? { ...f, dependsOn: [...(f.dependsOn ?? []), "billing/pay/refund"] }
        : f,
    );
    const { rerender } = render(
      <ProductPage
        domains={DOMAINS}
        features={features}
        view="dependencies"
        time={{ dates, index: 1 }}
      />,
    );
    expect(cell(0, 1)).toHaveTextContent("3");
    expect(cell(1, 1)).toHaveTextContent("1");
    expect(screen.getByTestId("dependency-matrix-headline")).toHaveTextContent(
      "4 dependencies run between teams",
    );
    rerender(
      <ProductPage
        domains={DOMAINS}
        features={features}
        view="dependencies"
        time={{ dates, index: 0 }}
      />,
    );
    expect(cell(0, 1)).toHaveTextContent("2");
    expect(cell(1, 1)).toBeEmptyDOMElement();
    expect(screen.getByTestId("dependency-matrix-headline")).toHaveTextContent(
      "3 dependencies run between teams",
    );
    // Refund is outside the moment, not outside the registry: the quiet count stays at one.
    expect(screen.getByTestId("dependency-matrix-unlisted")).toHaveTextContent(
      "1 dependency points to records outside this registry",
    );
  });
});
