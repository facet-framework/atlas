/** One notion of "drift measured" on every surface: a scan that sent a drift
 * list from a comparison that could not be made (no git baseline) measured
 * nothing, and no page may draw a drift legend, share or calm sentence for it. */

import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AtlasModel, RepoScan } from "@/model";
import { loadCorpus } from "@/model";
import { FACETRC, INDEX, RECORDS, SCAN } from "@/model/fixtures";
import Atlas from "./Atlas";
import type { Taxonomy } from "@/model/taxonomy";
import { domainViews, driftShareOf } from "./derive-reader";
import { driftMeasured } from "./derive-roles";

const withScan = (scan: Partial<RepoScan>): AtlasModel =>
  loadCorpus({ facetrc: FACETRC, index: INDEX, records: RECORDS, scan: { ...SCAN, ...scan } });

/** The same corpus with a declared taxonomy of its own areas: the reach counts only those. */
function declared(scan: Partial<RepoScan>): AtlasModel {
  const base = withScan(scan);
  const taxonomy: Taxonomy = {
    schemaVersion: "1",
    domains: domainViews(base).map((d) => ({
      name: d.id,
      title: d.title,
      purpose: "",
      classification: null,
      ownerTeam: "",
      capabilities: d.capabilities.map((c) => ({
        name: c.id,
        title: c.title,
        purpose: "",
        inherited: false,
        classification: null,
      })),
    })),
  };
  return { ...base, taxonomy };
}

const unmeasured = { drift: [], driftBaseline: { status: "no-baseline" } } as Partial<RepoScan>;
const measuredEmpty = { drift: [], driftBaseline: { status: "ok" } } as Partial<RepoScan>;
const measuredDrift = {
  drift: [{ id: "sync/conflict/last-write-wins", path: "a.rs", changedAt: "2026-07-26T14:02:00Z" }],
  driftBaseline: { status: "ok" },
} as Partial<RepoScan>;

beforeEach(() => {
  window.localStorage.clear();
  window.scrollTo = jest.fn();
});

describe("driftMeasured", () => {
  it("is false without a drift list and for an empty list with no baseline", () => {
    expect(driftMeasured(withScan({ drift: undefined }))).toBe(false);
    expect(driftMeasured(withScan(unmeasured))).toBe(false);
  });

  it("is true for a list from a made comparison, empty or not", () => {
    expect(driftMeasured(withScan(measuredEmpty))).toBe(true);
    expect(driftMeasured(withScan(measuredDrift))).toBe(true);
  });

  it("gives the mark no share where nothing was measured", () => {
    expect(driftShareOf(withScan(unmeasured), 10)).toBeNull();
    expect(driftShareOf(withScan(measuredEmpty), 10)).toBe(0);
  });
});

describe("the reach legend", () => {
  async function legend(scan: Partial<RepoScan>) {
    cleanup();
    window.history.replaceState(null, "", "/product");
    await act(async () => {
      render(<Atlas model={declared(scan)} readers={null} />);
    });
    await userEvent.click(screen.getByRole("radio", { name: "Reach" }));
    // The ring swatch is the reach legend's drift entry.
    return (await screen.findByTestId("reach-legend")).querySelectorAll(".t-a-reach__ring");
  }

  it("lists Drift only when drift was measured", async () => {
    expect(await legend(measuredEmpty)).toHaveLength(1);
    expect(await legend(measuredDrift)).toHaveLength(1);
    expect(await legend(unmeasured)).toHaveLength(0);
  });
});
