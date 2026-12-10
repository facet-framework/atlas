import type { DomainView, FeatureView } from "./model";
import { PLATE, STRIDE, SURFACE, VIEW, buildWorld, orbit, type Vec3 } from "./scene3d";
import {
  FOUNDATION,
  SEE_THROUGH,
  cableEnds,
  cableRoute,
  cablesAt,
  cablesOf,
  seenFromBehind,
  streetOpacity,
  streetOpacityGlsl,
  streetPass,
  wireMeshOf,
  wiredBuildings,
  wiringView,
} from "./wiring3d";

const D: DomainView[] = [
  {
    id: "shop",
    title: "Shop",
    purpose: "",
    cls: "core",
    team: "t",
    capabilities: [
      { id: "cart", title: "Cart", purpose: "", cls: "core" },
      { id: "pay", title: "Payment", purpose: "", cls: "core" },
    ],
  },
  {
    id: "ops",
    title: "Operations",
    purpose: "",
    cls: "support",
    team: "t",
    capabilities: [{ id: "log", title: "Logging", purpose: "", cls: "support" }],
  },
];

const feature = (id: string, dependsOn: string[] = []): FeatureView => {
  const [domain, capability] = id.split("/");
  return {
    id,
    slug: id.split("/")[2],
    domain,
    capability,
    summary: "",
    type: "feature",
    lifecycle: "active",
    owner: null,
    createdAt: "2026-11-01",
    scenarios: 1,
    proven: 1,
    anchors: 0,
    tests: 0,
    drift: 0,
    knowledgeOpen: 0,
    dependsOn,
  };
};

// Cart (0) depends on Payment (1) twice and on Logging (2) once; Logging
// depends on Cart once more. A dependency inside Cart, one on a record that is
// not in the city and one on itself lay no cable; a dependency named twice
// counts once.
const F: FeatureView[] = [
  feature("shop/cart/add", ["shop/pay/card", "shop/pay/card", "shop/cart/remove", "gone/x/y"]),
  feature("shop/cart/remove", ["shop/pay/card", "shop/pay/refund", "ops/log/ship"]),
  feature("shop/pay/card"),
  feature("shop/pay/refund"),
  feature("ops/log/ship", ["shop/cart/add", "ops/log/ship"]),
];

const W = buildWorld(D, F);

describe("the wiring under the city", () => {
  it("lays one cable per pair of capabilities whose records depend on each other", () => {
    const cables = cablesOf(W);
    expect(cables.map((c) => [W.buildings[c.from].key, W.buildings[c.to].key, c.links])).toEqual([
      ["shop/cart", "shop/pay", 3],
      ["shop/cart", "ops/log", 2],
    ]);
    // Two cables at Cart never share a depth.
    expect(cables.map((c) => c.layer)).toEqual([0, 1]);
    expect(wiredBuildings(cables)).toEqual([0, 1, 2]);
    expect(cablesAt(cables, 0)).toHaveLength(2);
    expect(cablesAt(cables, 1).map((c) => c.index)).toEqual([0]);
    expect(cablesAt(cables, -1)).toEqual([]);
    // Without any dependency, or with only one inside a capability, there is no cable.
    expect(
      cablesOf(buildWorld(D, [feature("shop/cart/a", ["shop/cart/b"]), feature("shop/cart/b")])),
    ).toEqual([]);
  });

  it("runs every cable below street level, from under one foundation to under the other", () => {
    const cables = cablesOf(W);
    const ends = cableEnds(W, cables);
    for (const c of cables) {
      const route = cableRoute(W, c, ends);
      expect(route.every((p) => p[1] < 0)).toBe(true);
      expect(route[0][1]).toBe(-FOUNDATION);
      expect(route[route.length - 1][1]).toBe(-FOUNDATION);
      for (const [point, b] of [
        [route[0], W.buildings[c.from]],
        [route[route.length - 1], W.buildings[c.to]],
      ] as const) {
        expect(point[0]).toBeGreaterThan(b.x0);
        expect(point[0]).toBeLessThan(b.x1);
        expect(point[2]).toBeGreaterThan(b.z0);
        expect(point[2]).toBeLessThan(b.z1);
      }
    }
    // The two cables leave Cart from different points.
    expect(ends.get("0:0")).not.toEqual(ends.get("1:0"));
  });

  it("draws a footprint under every building, a foundation under a wired one and a tube per cable", () => {
    const mesh = wireMeshOf(W);
    expect(mesh.length % STRIDE).toBe(0);
    const count = new Map<number, number>();
    const footprintsAt: number[] = [];
    let highestUnderground = -Infinity;
    for (let i = 0; i < mesh.length; i += STRIDE) {
      const surface = mesh[i + 12];
      count.set(surface, (count.get(surface) ?? 0) + 1);
      if (surface === SURFACE.footprint) footprintsAt.push(mesh[i + 1]);
      if (surface === SURFACE.wire || surface === SURFACE.foundation)
        highestUnderground = Math.max(highestUnderground, mesh[i + 1]);
    }
    // Cables and foundations lie wholly below street level.
    expect(highestUnderground).toBeLessThan(0);
    // One quad per building at the foot of its lowest storey.
    expect(count.get(SURFACE.footprint)).toBe(3 * 6);
    expect(new Set(footprintsAt)).toEqual(new Set([Math.fround(PLATE)]));
    // Four sides and a bottom per wired building.
    expect(count.get(SURFACE.foundation)).toBe(3 * 5 * 6);
    // Four faces along each of the fourteen pieces of two cables.
    expect(count.get(SURFACE.wire)).toBe(2 * 14 * 4 * 6);
    // Without cables only the footprints remain.
    expect(wireMeshOf(W, []).length / STRIDE).toBe(3 * 6);
  });

  it("makes the street see-through from below and keeps it solid from above", () => {
    const up: Vec3 = [0, 1, 0];
    const plate: Vec3 = [0, PLATE + 0.04, 0];
    const above: Vec3 = [10, 30, 10];
    const below: Vec3 = [10, -12, 10];
    expect(seenFromBehind(above, plate, up)).toBe(false);
    expect(seenFromBehind(below, plate, up)).toBe(true);
    for (const surface of ["ground", "plate", "kerb"] as const) {
      expect(streetOpacity(surface, above, plate, up)).toBe(1);
      expect(streetOpacity(surface, below, plate, up)).toBe(SEE_THROUGH[surface]);
      expect(SEE_THROUGH[surface]).toBeGreaterThan(0);
      expect(SEE_THROUGH[surface]).toBeLessThan(0.5);
    }
    // The ground nearly vanishes; the plates keep the districts' outline.
    expect(SEE_THROUGH.ground).toBeLessThan(SEE_THROUGH.plate);
    // The shader's rule is written from the same values and the same test.
    const glsl = streetOpacityGlsl();
    expect(glsl).toContain("dot(n, eye - point) >= 0.0) return 1.0;");
    for (const value of Object.values(SEE_THROUGH)) expect(glsl).toContain(`return ${value};`);
    // From above the street is drawn solid and keeps its depth; from below it is blended.
    expect(streetPass(above)).toEqual({ blend: false, depthWrite: true });
    expect(streetPass(below)).toEqual({ blend: true, depthWrite: false });
    expect(streetPass([0, PLATE, 0])).toEqual({ blend: true, depthWrite: false });
  });

  it("tilts below the street towards the wired buildings, and nowhere without a cable", () => {
    const cables = cablesOf(W);
    const view = wiringView(W, cables, 200)!;
    expect(view.pitch).toBe(VIEW.underPitch);
    expect(view.pitch).toBeLessThan(0);
    expect(view.dist).toBeLessThanOrEqual(200);
    const wired = wiredBuildings(cables).map((i) => W.buildings[i]);
    expect(view.tx).toBeGreaterThanOrEqual(Math.min(...wired.map((b) => b.x0)));
    expect(view.tx).toBeLessThanOrEqual(Math.max(...wired.map((b) => b.x1)));
    expect(wiringView(W, [], 200)).toBeNull();
    // Only with the wiring may a drag tilt the view below the street.
    const c = { tx: 0, ty: 0, tz: 0, yaw: 0, pitch: 0.3, dist: 50 };
    expect(orbit(c, 0, -1000).pitch).toBe(VIEW.minPitch);
    expect(orbit(c, 0, -1000, true).pitch).toBe(VIEW.minUnderPitch);
    expect(orbit(c, 0, 1000, true).pitch).toBe(VIEW.maxPitch);
  });
});
