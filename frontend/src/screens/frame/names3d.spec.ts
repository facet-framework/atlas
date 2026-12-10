import { iso, layoutCity, RECORD_STEP, wrapLabel } from "./city";
import type { DomainView, FeatureView } from "./model";
import {
  MOST_SCALE,
  PLAN_TYPE,
  PLAN_UNIT,
  blockOf,
  cornersOf,
  estimate,
  frontSide,
  floorsOnScreen,
  nameAt,
  nameSeen,
  onScreen,
  namesApart,
  namesOnScreen,
  edgeOf,
  recordFit,
  recordRoom,
  RECORD_LEAST_SHARE,
  LEAST_PX,
  type ScreenName,
} from "./names3d";
import { DOMAINS, FEATURES } from "./data.spec-support";
import {
  NAME_HEIGHT,
  RECORDS_PITCH,
  farDistance,
  recordsDistance,
  PLAN_FLOOR,
  PLAN_SCALE,
  PLAN_UNTIL,
  PLATE,
  VIEW,
  buildWorld,
  homeCamera,
  homeView,
  flatOf,
  pan,
  pick,
  nearestDist,
  project,
  viewProjection,
  type Camera,
} from "./scene3d";

/** Whether two quadrilaterals on the screen share a point: no side of
 * either separates them. */
const meet = (a: number[][], b: number[][]) =>
  ![a, b].some((poly) =>
    poly.some(([x0, y0], i) => {
      const [x1, y1] = poly[(i + 1) % 4];
      const along = (q: number[][]) => q.map(([x, y]) => (y1 - y0) * x + (x0 - x1) * y);
      const pa = along(a);
      const pb = along(b);
      return Math.max(...pa) < Math.min(...pb) || Math.max(...pb) < Math.min(...pa);
    }),
  );

const feature = (id: string, scenarios = 1): FeatureView => {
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
    scenarios,
    proven: 0,
    anchors: 0,
    tests: 0,
    drift: 0,
    knowledgeOpen: 0,
  };
};

const area = (id: string, title: string, caps: [string, string][]): DomainView => ({
  id,
  title,
  purpose: "",
  cls: "core",
  team: "t",
  capabilities: caps.map(([cid, ctitle]) => ({ id: cid, title: ctitle, purpose: "", cls: "core" })),
});

const D = [
  area("shop", "Shop", [
    ["cart", "Cart"],
    ["pay", "Payment"],
    ["ship", "A capability whose name is far longer than its lot"],
  ]),
  area("ops", "Operations", [["log", "Logging"]]),
];
const F = [
  feature("shop/cart/a", 3),
  feature("shop/cart/b", 2),
  feature("shop/pay/a"),
  feature("shop/ship/a"),
  feature("ops/log/a"),
];
const W = buildWorld(D, F);

const SIZE = { w: 900, h: 450 };
const home = homeView(W, SIZE.w / SIZE.h);
const plan = homeCamera(home.dist, false, home.at);
const namesAt = (c: Camera, w = SIZE.w, h = SIZE.h, capabilities = true) =>
  namesOnScreen(W, c, viewProjection(c, w / h), w, h, { capabilities });
const byId = (names: ScreenName[], place: string, index: number) =>
  names.find((n) => n.place === place && n.index === index)!;

describe("names of the 3D city, set as the plan sets them", () => {
  it("writes along the side that faces the camera, from left to right, never upside down", () => {
    // From the plan's angle, the edge the plan writes on: the front left one.
    expect(frontSide(VIEW.yaw)).toEqual({ normal: [0, 1], along: [1, -0] });
    for (let k = 0; k < 24; k += 1) {
      const c = { ...plan, yaw: (k * Math.PI) / 12, home: undefined, dist: 60 };
      const names = namesAt(c);
      expect(names.length).toBeGreaterThan(0);
      for (const n of names) {
        expect(n.angle).toBeGreaterThan(-90);
        expect(n.angle).toBeLessThan(90);
      }
    }
  });

  it("stands every name where the plan stands it, in the plan's size, from the home view", () => {
    const names = namesAt(plan);
    const layout = layoutCity(D, F);
    // The plan's own drawing: where it starts each name, in its drawing units.
    const planAt = (n: ScreenName): [number, number] => {
      const type = PLAN_TYPE[n.kind];
      const r =
        n.place === "district"
          ? layout.districts[n.index]
          : layout.blocks.find((b) => b.key === W.buildings[n.index].key)!;
      const [x, y] = iso(r.x + type.inset, r.y + r.d);
      return [x * PLAN_UNIT, y * PLAN_UNIT + type.below];
    };
    // Every name is there, at the plan's angle.
    expect(names).toHaveLength(W.districts.length + W.buildings.length);
    for (const n of names) expect(Math.abs(n.angle - 30)).toBeLessThan(0.6);
    // The plan and the view differ by one scale and one shift: every name
    // stands where the plan would, scaled as the plan's drawing is scaled.
    const k = names[0].scale;
    // The precondition: names as large as the plan's, not held at their limit.
    expect(k).toBeLessThan(MOST_SCALE);
    for (const n of names) expect(n.scale).toBeCloseTo(k, 1);
    const [a, b] = [names[0], names[names.length - 1]];
    const [pa, pb] = [planAt(a), planAt(b)];
    // Within a pixel and a percent: the view keeps a trace of perspective.
    const near = (got: number, want: number) =>
      expect(Math.abs(got - want)).toBeLessThan(1 + Math.abs(want) * 0.01);
    near(b.x - a.x, (pb[0] - pa[0]) * k);
    near(b.y - a.y, (pb[1] - pa[1]) * k);
    for (const n of names) {
      const p = planAt(n);
      near(n.x - a.x, (p[0] - pa[0]) * k);
      near(n.y - a.y, (p[1] - pa[1]) * k);
    }
    // In the plan's type: a capability's name breaks into lines where the plan breaks it.
    const ship = byId(
      names,
      "building",
      W.buildings.findIndex((x) => x.key === "shop/ship"),
    );
    const block = layout.blocks.find((x) => x.key === "shop/ship")!;
    expect(ship.lines).toEqual(wrapLabel(ship.full, (block.w * PLAN_UNIT) / 5.6));
    expect(ship.lines.join(" ")).toBe("A capability whose name is far longer than its lot");
    expect(byId(names, "district", 1).lines).toEqual(["Operations"]);
  });

  it("grows with the zoom up to a limit, and leaves out names too small to read", () => {
    const k = namesAt(plan, 700, 350)[0].scale;
    expect(k).toBeLessThan(MOST_SCALE);
    const closer = namesAt({ ...plan, dist: plan.dist / 1.5 }, 700, 350);
    expect(closer[0].scale).toBeGreaterThan(k);
    for (const n of namesAt({ ...plan, dist: VIEW.minDist }))
      expect(n.scale).toBeLessThanOrEqual(MOST_SCALE);
    // In a small view, capabilities are too small to read before areas are.
    const widths = [480, 400, 320, 240, 200, 160, 120];
    const small = widths
      .map((w) => namesAt(homeCamera(homeView(W, 2).dist, false, homeView(W, 2).at), w, w / 2))
      .find((names) => names.length && names.every((n) => n.kind === "area"))!;
    expect(small).toBeDefined();
    expect(namesAt(homeCamera(homeView(W, 2).dist, false, homeView(W, 2).at), 40, 20)).toEqual([]);
  });

  it("neither adds nor removes a name inside the view when the camera pans", () => {
    const c = { ...plan, dist: plan.dist / 2.5 };
    const id = (n: ScreenName) => `${n.place}${n.index}`;
    // Well inside the view: a short pan cannot carry such a name past the
    // edge where names are left out.
    const middle = (n: ScreenName) =>
      n.x > 100 && n.x < SIZE.w - 100 && n.y > 100 && n.y < SIZE.h - 100;
    const before = namesAt(c);
    expect(before.filter(middle).length).toBeGreaterThan(0);
    for (const [dx, dy] of [
      [40, 0],
      [-30, 25],
    ]) {
      const after = namesAt(pan(c, dx, dy, W));
      const had = new Set(before.map(id));
      const has = new Set(after.map(id));
      expect(after.filter(middle).filter((n) => !had.has(id(n)))).toEqual([]);
      expect(before.filter(middle).filter((n) => !has.has(id(n)))).toEqual([]);
    }
  });

  it("names only the places it is asked to, and no capability where pins name them", () => {
    const c = plan;
    const only = namesOnScreen(W, c, viewProjection(c, 2), SIZE.w, SIZE.h, {
      capabilities: true,
      shown: (place, index) => place === "building" && index === 0,
    });
    expect(only.map((n) => [n.place, n.index])).toEqual([["building", 0]]);
    expect(namesAt(c, SIZE.w, SIZE.h, false).every((n) => n.kind === "area")).toBe(true);
  });

  it("lays every name on the ground, so its depth is the ground's wherever it is drawn", () => {
    const c = { ...plan, dist: plan.dist / 3, pitch: 0.6 };
    const view = { c, matrix: viewProjection(c, SIZE.w / SIZE.h), ...SIZE };
    const n = namesAt(c).find((x) => x.kind === "area")!;
    const block = blockOf(n.kind, n.lines, estimate);
    const corners = cornersOf(n, block, view)!;
    expect(corners).toHaveLength(4);
    // The corners stand where the plan's text stands on the screen.
    expect(corners[0][0]).toBeLessThan(corners[1][0]);
    for (const q of corners) expect(Math.abs(q[2])).toBeLessThanOrEqual(1);
    // The ground's depth runs linearly across the screen: the middle of the
    // block lies as deep as the mean of its corners.
    const mx = (block.x0 + block.x1) / 2;
    const my = (block.y0 + block.y1) / 2;
    const middle = cornersOf(n, { x0: mx, y0: my, x1: mx, y1: my }, view)![0][2];
    const mean = corners.reduce((sum, q) => sum + q[2], 0) / 4;
    expect(middle).toBeCloseTo(mean, 5);
    // Lower on the screen is nearer the camera.
    expect(corners[3][2]).toBeLessThan(corners[0][2]);
    // Just above the plates and blocks, below the towers, at every zoom.
    expect(NAME_HEIGHT).toBeGreaterThan(PLATE + 0.005);
    expect(NAME_HEIGHT).toBeLessThan(PLAN_FLOOR);
  });

  it("counts a name as seen unless towers stand in front of all of it", () => {
    const tall = buildWorld(
      D,
      D.flatMap((d) =>
        d.capabilities.flatMap((cap) =>
          Array.from({ length: 4 }, (_, i) => feature(`${d.id}/${cap.id}/r${i}`, 30)),
        ),
      ),
    );
    const empty = buildWorld(D, []);
    // Seen low from every side in turn, so towers stand in front of names.
    const seenIn = (world: typeof W) => {
      const h = homeView(world, SIZE.w / SIZE.h);
      return [0, 1, 2, 3, 4, 5, 6, 7].flatMap((turn) => {
        const c = {
          ...homeCamera(h.dist, false, h.at),
          pitch: 0.3,
          dist: h.dist * 0.6,
          yaw: (turn * Math.PI) / 4,
        };
        const view = { c, matrix: viewProjection(c, SIZE.w / SIZE.h), ...SIZE };
        const names = namesOnScreen(world, c, view.matrix, SIZE.w, SIZE.h, { capabilities: true });
        expect(names.length).toBeGreaterThan(0);
        return names.map((n) => nameSeen(world, n, blockOf(n.kind, n.lines, estimate), view));
      });
    };
    // Where nothing stands, every name is seen.
    expect(seenIn(empty).every(Boolean)).toBe(true);
    // Thirty records to a capability, the towers in front cover some names whole.
    expect(seenIn(tall).some((x) => !x)).toBe(true);
  });

  it("tests a name only against the towers whose place on the screen meets it", () => {
    const tall = buildWorld(
      D,
      D.flatMap((d) =>
        d.capabilities.flatMap((cap) =>
          Array.from({ length: 4 }, (_, i) => feature(`${d.id}/${cap.id}/r${i}`, 30)),
        ),
      ),
    );
    const h = homeView(tall, SIZE.w / SIZE.h);
    const whole = { x0: -Infinity, y0: -Infinity, x1: Infinity, y1: Infinity };
    for (const pitch of [0.3, 0.45, 0.8])
      for (const dist of [1, 0.6, 0.3]) {
        const c = { ...homeCamera(h.dist, false, h.at), pitch, dist: h.dist * dist };
        const view = { c, matrix: viewProjection(c, SIZE.w / SIZE.h), ...SIZE };
        const floors = floorsOnScreen(tall, view);
        const every = tall.floors.map((f) => ({ index: f.index, rect: whole }));
        for (const n of namesOnScreen(tall, c, view.matrix, SIZE.w, SIZE.h, {
          capabilities: true,
        })) {
          const block = blockOf(n.kind, n.lines, estimate);
          // The same answer as testing every storey, with fewer tests.
          expect(nameSeen(tall, n, block, view, floors)).toBe(
            nameSeen(tall, n, block, view, every),
          );
        }
      }
  });

  it("finds an area's name under the pointer, but not where a building stands in front of it", () => {
    const tall = buildWorld(
      D,
      D.flatMap((d) =>
        d.capabilities.flatMap((cap) =>
          Array.from({ length: 4 }, (_, i) => feature(`${d.id}/${cap.id}/r${i}`, 30)),
        ),
      ),
    );
    const bare = buildWorld(D, []);
    const h = homeView(tall, SIZE.w / SIZE.h);
    let covered = 0;
    let open = 0;
    for (const pitch of [0.3, 0.45, 0.6])
      for (const turn of [0, 1, 2, 3]) {
        // Close enough to be the city, where buildings stand tall.
        const c = {
          ...homeCamera(h.dist, false, h.at),
          dist: h.dist * PLAN_UNTIL * 0.9,
          pitch,
          yaw: (turn * Math.PI) / 2 + 0.6,
        };
        expect(flatOf(c)).toBe(0);
        const view = { c, matrix: viewProjection(c, SIZE.w / SIZE.h), ...SIZE };
        // The same city with its buildings and without any.
        for (const world of [tall, bare]) {
          const names = namesOnScreen(world, c, view.matrix, SIZE.w, SIZE.h, {
            capabilities: false,
          }).map((name) => ({ name, block: blockOf(name.kind, name.lines, estimate) }));
          for (const { name, block } of names) {
            if (name.place !== "district") continue;
            for (let k = 0.05; k < 1; k += 0.1) {
              const v = (block.y0 + block.y1) / 2;
              const [x, y] = onScreen(name, block.x0 + (block.x1 - block.x0) * k, v);
              if (x < 0 || y < 0 || x > SIZE.w || y > SIZE.h) continue;
              const hit = nameAt(world, names, view, x, y);
              const place = pick(
                world,
                c,
                c.dist * 3,
                (x / SIZE.w) * 2 - 1,
                1 - (y / SIZE.h) * 2,
                2,
              );
              // The name takes the pointer where nothing stands in front of
              // it; where it does not, a building in front takes the click.
              expect(hit ? hit.place : place && "building in front").toBe(
                hit ? "district" : "building in front",
              );
              if (hit) open += 1;
              else covered += 1;
            }
          }
        }
      }
    expect(open).toBeGreaterThan(0);
    expect(covered).toBeGreaterThan(0);
    // Off every name, no name.
    const c = { ...homeCamera(h.dist, false, h.at), pitch: 0.45 };
    const view = { c, matrix: viewProjection(c, SIZE.w / SIZE.h), ...SIZE };
    expect(nameAt(tall, [], view, 10, 10)).toBeNull();
  });
});

describe("records named at the feet of their towers", () => {
  // A dense capability: eighteen records on the cart's block, some with long names.
  const NAMES = ["Add", "Remove an item", "Apply a voucher code", "Totals", "Reconciliation"];
  const dense = Array.from({ length: 18 }, (_, i) => ({
    ...feature(`shop/cart/r${i}`, 1 + (i % 5)),
    title: NAMES[i % NAMES.length],
  }));
  const T = buildWorld(
    D,
    [...dense, feature("shop/pay/a", 2), feature("ops/log/a")],
    "tests",
    "towers",
  );
  const th = homeView(T, SIZE.w / SIZE.h);
  const near = (yaw = 0, pitch = 0.45, k = 0.12) => {
    const c = { ...homeCamera(th.dist, false, th.at), yaw, pitch, dist: th.dist * k };
    // The camera's target on the cart's block.
    const cart = T.buildings.find((b) => b.key === "shop/cart")!;
    return { ...c, tx: (cart.x0 + cart.x1) / 2, tz: (cart.z0 + cart.z1) / 2 };
  };
  const namesOf = (c: Camera, records = true) =>
    namesOnScreen(T, c, viewProjection(c, SIZE.w / SIZE.h), SIZE.w, SIZE.h, {
      capabilities: true,
      records,
    });

  it("names a tower with its record's name under its front edge, or its id's last segment", () => {
    const c = near();
    const names = namesOf(c).filter((n) => n.kind === "record");
    expect(names.length).toBeGreaterThan(0);
    for (const n of names) {
      const f = T.floors[n.index];
      expect(n.place).toBe("floor");
      expect(n.full).toBe(f.feature.title);
      // The name's first line starts within its tower's cell, below the
      // tower's front edge on the screen.
      const m = viewProjection(c, SIZE.w / SIZE.h);
      const t = f.tower!;
      const edge = [t.x0, t.x1].map((x) => project(m, [x, 0, t.z1], SIZE.w, SIZE.h)!);
      expect(n.y).toBeGreaterThan(Math.min(edge[0][1], edge[1][1]));
    }
    // Without a title, the last segment of the id.
    const bare = buildWorld(D, [feature("shop/cart/plain-id")], "tests", "towers");
    const bh = homeView(bare, SIZE.w / SIZE.h);
    const bc = { ...homeCamera(bh.dist, false, bh.at), dist: bh.dist * 0.2 };
    const named = namesOnScreen(bare, bc, viewProjection(bc, SIZE.w / SIZE.h), SIZE.w, SIZE.h, {
      capabilities: true,
      records: true,
      featured: [0],
    }).find((n) => n.kind === "record")!;
    expect(named.full).toBe("plain-id");
    // Buildings mode names no record, nor does a view that is not asked to.
    expect(namesAt(plan).some((n) => n.kind === "record")).toBe(false);
    const flat = namesOnScreen(W, plan, viewProjection(plan, 2), SIZE.w, SIZE.h, {
      capabilities: true,
      records: true,
      featured: W.floors.map((f) => f.index),
    });
    expect(flat.some((n) => n.kind === "record")).toBe(false);
    expect(namesOf(c, false).some((n) => n.kind === "record")).toBe(false);
  });

  it("fits a name to its tower's cell, breaking or shrinking it, and leaves out one that cannot fit", () => {
    const room = { width: 60, depth: 12 };
    // Short enough: one line at its plan size.
    expect(recordFit("Add", room)).toEqual({
      lines: ["Add"],
      share: 1,
      width: estimate("Add", "record"),
    });
    // Too wide for one line: two, broken where the wider line is shortest.
    const two = recordFit("Apply a voucher code", { width: 60, depth: 30 })!;
    expect(two.lines).toEqual(["Apply a", "voucher code"]);
    // Never wider than the cell, never deeper than the gap.
    for (const name of NAMES)
      for (const r of [room, { width: 30, depth: 8 }, { width: 90, depth: 20 }]) {
        const fit = recordFit(name, r);
        if (!fit) continue;
        expect(fit.width).toBeLessThanOrEqual(r.width + 1e-9);
        const type = PLAN_TYPE.record;
        expect(
          fit.share * (type.below + type.size * 0.3 + (fit.lines.length - 1) * type.line),
        ).toBeLessThanOrEqual(r.depth + 1e-9);
        expect(fit.share).toBeGreaterThanOrEqual(RECORD_LEAST_SHARE);
        expect(fit.lines.length).toBeLessThanOrEqual(2);
      }
    // A word that would have to shrink too far is left out, not cut.
    expect(recordFit("Supercalifragilistic", { width: 20, depth: 12 })).toBeNull();
    // The room is the tower's cell across, and the gap to the next one in depth.
    expect(recordRoom({ x0: 1, x1: 2.6, cell: 3.2 })).toEqual({
      width: 32,
      depth: 16,
    });
  });

  it("draws a record's name as large as a capability's", () => {
    expect(PLAN_TYPE.record.size).toBe(PLAN_TYPE.capability.size);
    expect(PLAN_TYPE.record.line).toBe(PLAN_TYPE.capability.line);
  });

  it("shrinks a name to fit its cell down to 35 % of its size, and leaves out one that would need less", () => {
    expect(RECORD_LEAST_SHARE).toBe(0.35);
    const word = "Reconciliation";
    const wide = estimate(word, "record");
    expect(recordFit(word, { width: wide * 0.5, depth: 40 })?.share).toBeCloseTo(0.5, 9);
    expect(recordFit(word, { width: wide * 0.36, depth: 40 })?.share).toBeCloseTo(0.36, 9);
    expect(recordFit(word, { width: wide * 0.34, depth: 40 })).toBeNull();
    // Too deep for the gap even on one line at 35 %: left out too.
    const deep = PLAN_TYPE.record.below + PLAN_TYPE.record.size * 0.3;
    expect(recordFit("Add", { width: 100, depth: deep * 0.34 })).toBeNull();
  });

  it("packs the towers as close as the plan's records, one cell for any count", () => {
    const cell = RECORD_STEP * PLAN_SCALE;
    for (const f of T.floors) {
      expect(f.tower!.cell).toBeCloseTo(cell, 9);
      expect(f.tower!.x1 - f.tower!.x0).toBeCloseTo(cell * 0.62, 9);
    }
    // Fewer records, as at an earlier date, keep the same cells.
    const fewer = buildWorld(D, dense.slice(0, 5), "tests", "towers");
    for (const f of fewer.floors) expect(f.tower!.cell).toBeCloseTo(cell, 9);
    // A real registry too, every tower in the same cell.
    const R = buildWorld(DOMAINS, FEATURES, "tests", "towers");
    expect(new Set(R.floors.map((f) => f.tower!.cell.toFixed(9))).size).toBe(1);
  });

  // The Records view of a real registry, on the product page.
  const R = buildWorld(DOMAINS, FEATURES, "tests", "towers");
  const [RW, RH] = [1352, 398];
  const rv = homeView(R, RW / RH);
  const records: Camera = {
    ...homeCamera(rv.dist, false, rv.at),
    pitch: RECORDS_PITCH,
    dist: recordsDistance(rv.dist, farDistance(R, RW / RH)),
  };
  const rm = viewProjection(records, RW / RH);
  const recordsNamed = (featured?: number[]) =>
    namesApart(
      namesOnScreen(R, records, rm, RW, RH, { capabilities: true, records: true, featured }).map(
        (n) => ({ name: n, block: blockOf(n.kind, n.lines, estimate) }),
      ),
    );
  /** The towers whose name does not fit their cell, at the front of the view. */
  const unfit = R.floors.filter((f) => {
    if (recordFit(f.feature.title || f.feature.slug, recordRoom(f.tower!))) return false;
    const p = project(rm, [(f.tower!.x0 + f.tower!.x1) / 2, 0, f.tower!.z1], RW, RH);
    return !!p && p[0] > 100 && p[0] < RW - 200 && p[1] > 60 && p[1] < RH - 60;
  });

  /** The left corner of a tower's front edge, where its record's name starts,
   * and where it and the other front corner are drawn. */
  const cornerOf = (index: number, c: Camera, m: Float32Array, w: number, h: number, world = R) => {
    const t = world.floors[index].tower!;
    const side = frontSide(c.yaw);
    const edge = edgeOf(t, side);
    const end: [number, number] = [
      edge.start[0] + side.along[0] * edge.length,
      edge.start[1] + side.along[1] * edge.length,
    ];
    return {
      world: edge.start,
      at: project(m, [edge.start[0], 0, edge.start[1]], w, h)!,
      end: project(m, [end[0], 0, end[1]], w, h)!,
      along: side.along,
    };
  };

  it("starts a record's name at the left corner of its tower's foundation, shrunk or at full size", () => {
    // The Records view of a real registry, with a hovered and a chosen
    // tower, and the dense capability close up, where names break in two.
    const views = [
      { world: R, c: records, w: RW, h: RH, featured: [unfit[0].index, unfit.at(-1)!.index] },
      { world: T, c: near(0.3, 0.6), w: SIZE.w, h: SIZE.h, featured: [] },
    ];
    const all: ScreenName[] = [];
    const bad: string[] = [];
    for (const { world, c, w, h, featured } of views) {
      const m = viewProjection(c, w / h);
      const names = namesOnScreen(world, c, m, w, h, {
        capabilities: false,
        records: true,
        everyFitted: true,
        featured,
      }).filter((n) => n.kind === "record");
      all.push(...names);
      for (const n of names) {
        const t = world.floors[n.index].tower!;
        const corner = cornerOf(n.index, c, m, w, h, world);
        // A corner of the foundation, the left one of its front side.
        const near = (v: number, a: number, b: number) =>
          Math.min(Math.abs(v - a), Math.abs(v - b));
        expect(near(corner.world[0], t.x0, t.x1)).toBeLessThan(1e-9);
        expect(near(corner.world[1], t.z0, t.z1)).toBeLessThan(1e-9);
        expect(corner.end[0]).toBeGreaterThan(corner.at[0]);
        // The name's start, on its first baseline, is drawn there, below it
        // by the plan's offset.
        const start = [n.x, n.y - PLAN_TYPE.record.below * n.scale];
        const off = Math.hypot(start[0] - corner.at[0], start[1] - corner.at[1]);
        if (off > 0.15) bad.push(`${n.full} ${off.toFixed(2)}`);
      }
    }
    expect(bad).toEqual([]);
    // The precondition: shrunk names and full-size ones, on one line and on two.
    expect(all.some((n) => n.featured)).toBe(true);
    expect(all.some((n) => n.scale < MOST_SCALE && !n.featured)).toBe(true);
    expect(all.some((n) => n.lines.length === 1)).toBe(true);
    expect(all.some((n) => n.lines.length === 2)).toBe(true);
  });

  it("keeps a record's name on its tower's corner as the view turns all the way round", () => {
    // Round the Records view's target, as dragging turns it.
    const [w, h] = [RW, RH];
    const seen = new Map<number, number>();
    const bad: string[] = [];
    for (let step = 0; step < 72; step += 1) {
      const c: Camera = { ...records, yaw: records.yaw + (step * Math.PI) / 36 };
      const m = viewProjection(c, w / h);
      const names = namesOnScreen(R, c, m, w, h, {
        capabilities: false,
        records: true,
        everyFitted: true,
      }).filter((n) => n.kind === "record");
      for (const n of names) {
        seen.set(n.index, (seen.get(n.index) ?? 0) + 1);
        const corner = cornerOf(n.index, c, m, w, h);
        // Its start where the ground's corner is drawn, along the edge as the
        // ground runs, as large as the ground draws the plan's units there.
        const start = [n.x, n.y - PLAN_TYPE.record.below * n.scale];
        const [dx, dy] = [corner.end[0] - corner.at[0], corner.end[1] - corner.at[1]];
        const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
        const next = project(
          m,
          [
            corner.world[0] + corner.along[0] * PLAN_SCALE,
            0,
            corner.world[1] + corner.along[1] * PLAN_SCALE,
          ],
          w,
          h,
        )!;
        const ground = Math.hypot(next[0] - corner.at[0], next[1] - corner.at[1]) / PLAN_UNIT;
        const share = recordFit(n.full, recordRoom(R.floors[n.index].tower!))!.share;
        if (
          Math.hypot(start[0] - corner.at[0], start[1] - corner.at[1]) > 0.15 ||
          Math.abs(n.angle - angle) > 0.06 ||
          Math.abs(n.scale - Math.min(MOST_SCALE, ground) * share) > 0.001
        )
          bad.push(`${n.full} at step ${step}`);
      }
    }
    expect(bad.slice(0, 5)).toEqual([]);
    // The precondition: names seen from many sides.
    expect([...seen.values()].filter((k) => k >= 20).length).toBeGreaterThan(5);
  });

  it("draws a featured tower's name at full size where it would fit only shrunk", () => {
    const opts = { capabilities: false, records: true, everyFitted: true };
    const plain = namesOnScreen(R, records, rm, RW, RH, opts).filter((n) => n.kind === "record");
    // A tower in view whose name fits its cell only at part of its size.
    const part = plain.find((n) => {
      const share = recordFit(n.full, recordRoom(R.floors[n.index].tower!))!.share;
      return share < 0.9 && Math.abs(n.angle) < 30;
    })!;
    expect(part).toBeDefined();
    const share = recordFit(part.full, recordRoom(R.floors[part.index].tower!))!.share;
    const named = namesOnScreen(R, records, rm, RW, RH, { ...opts, featured: [part.index] }).find(
      (n) => n.kind === "record" && n.index === part.index,
    )!;
    expect(named.featured).toBe(true);
    // As large as the plan draws it: the shrunk name's scale without its share.
    expect(named.scale / (part.scale / share)).toBeCloseTo(1, 1);
    expect(named.scale).toBeGreaterThan(part.scale * 1.1);
    expect(named.lines.join(" ")).toBe(named.full);
  });

  it("lets the hovered tower's name win over the chosen one's, whichever stands first", () => {
    // Two towers side by side in the dense capability whose whole names
    // meet, seen from a little farther off.
    const c = near(0.3, 0.6, 0.3);
    const m = viewProjection(c, SIZE.w / SIZE.h);
    const named = (featured: number[]) =>
      namesOnScreen(T, c, m, SIZE.w, SIZE.h, {
        capabilities: false,
        records: true,
        featured,
      }).filter((n) => n.featured);
    const kept = (featured: number[]) =>
      namesApart(
        named(featured).map((n) => ({ name: n, block: blockOf(n.kind, n.lines, estimate) })),
      ).map(({ name: n }) => n.index);
    const cart = T.floors.filter((f) => f.feature.id.startsWith("shop/cart/")).map((f) => f.index);
    let pair: [number, number] | undefined;
    for (const lo of cart)
      for (const hi of cart)
        if (!pair && lo < hi && named([lo, hi]).length === 2 && kept([lo, hi]).length === 1)
          pair = [lo, hi];
    expect(pair).toBeDefined();
    const [lo, hi] = pair!;
    // Hovered first in the list, though its floor comes later.
    expect(kept([hi, lo])).toEqual([hi]);
    expect(kept([lo, hi])).toEqual([lo]);
  });

  it("names a featured tower even where its name is too small to read at Capabilities", () => {
    // From the home view, where no record's name is large enough to read.
    const far: Camera = { ...homeCamera(rv.dist, false, rv.at), pitch: RECORDS_PITCH };
    const fm = viewProjection(far, RW / RH);
    const opts = { capabilities: true, records: true };
    expect(namesOnScreen(R, far, fm, RW, RH, opts).filter((n) => n.kind === "record")).toEqual([]);
    // A tower in the middle of the view whose name fits its cell: one that
    // only its size leaves out.
    const fitted = namesOnScreen(R, far, fm, RW, RH, { ...opts, everyFitted: true });
    const whole = fitted.find(
      (n) =>
        n.kind === "record" && Math.abs(n.x - RW / 2) < RW / 4 && Math.abs(n.y - RH / 2) < RH / 4,
    )!;
    expect(whole).toBeDefined();
    const named = namesOnScreen(R, far, fm, RW, RH, { ...opts, featured: [whole.index] }).filter(
      (n) => n.kind === "record",
    );
    expect(named.map((n) => [n.index, n.featured])).toEqual([[whole.index, true]]);
    expect(PLAN_TYPE.record.size * named[0].scale).toBeLessThan(LEAST_PX.record * 1.5);
  });

  it("keeps a featured name while any of it is on the screen, its start already off the left edge", () => {
    const c0 = near(0.3, 0.6);
    const f = T.floors.find((x) => x.feature.title === "Apply a voucher code")!;
    const t = f.tower!;
    let startOff = 0;
    const missing: number[] = [];
    // The camera's target moved along the ground, the tower across the view.
    for (let d = -12; d <= 12; d += 0.05) {
      const c = { ...c0, tx: c0.tx + d * Math.cos(c0.yaw), tz: c0.tz - d * Math.sin(c0.yaw) };
      const m = viewProjection(c, SIZE.w / SIZE.h);
      const n = namesOnScreen(T, c, m, SIZE.w, SIZE.h, {
        capabilities: false,
        records: true,
        featured: [f.index],
      }).find((x) => x.index === f.index);
      const mid = project(m, [(t.x0 + t.x1) / 2, 0, (t.z0 + t.z1) / 2], SIZE.w, SIZE.h);
      // While the tower's middle is on the screen, its name is drawn.
      if (mid && mid[0] > 0 && mid[0] < SIZE.w && mid[1] > 0 && mid[1] < SIZE.h)
        if (!n) missing.push(d);
      if (n && n.x < -40) startOff += 1;
    }
    expect(missing).toEqual([]);
    // The precondition: its start lay off the view while it was drawn.
    expect(startOff).toBeGreaterThan(0);
  });

  it("draws a record's name at Records only where it fits its tower's cell", () => {
    const names = recordsNamed().filter(({ name: n }) => n.kind === "record");
    expect(names.length).toBeGreaterThan(0);
    for (const { name: n } of names) {
      const f = R.floors[n.index];
      expect(recordFit(n.full, recordRoom(f.tower!))).not.toBeNull();
      expect(n.featured).toBeUndefined();
    }
    // The precondition: some towers in view have a name too long for them,
    // and none of those is named.
    expect(unfit.length).toBeGreaterThan(0);
    const named = new Set(names.map(({ name: n }) => n.index));
    for (const f of unfit) expect(named.has(f.index)).toBe(false);
  });

  it("always names the hovered and the chosen tower, at full size, over the names beside it", () => {
    const [hovered, chosen] = [unfit[0].index, unfit.at(-1)!.index];
    expect(hovered).not.toBe(chosen);
    const all = namesOnScreen(R, records, rm, RW, RH, {
      capabilities: true,
      records: true,
      featured: [hovered, chosen],
    });
    const drawn = recordsNamed([hovered, chosen]);
    for (const index of [hovered, chosen]) {
      const n = drawn.find(({ name: x }) => x.kind === "record" && x.index === index)?.name;
      expect(n?.featured).toBe(true);
      // Its whole name at its plan size, on one line or two.
      expect(n!.full).toBe(R.floors[index].feature.title || R.floors[index].feature.slug);
      expect(n!.lines.join(" ")).toBe(n!.full);
      expect(n!.lines.length).toBeLessThanOrEqual(2);
      expect(all.find((x) => x.kind === "record" && x.index === index)).toEqual(n);
      // Not shrunk: as large as the ground under it draws the plan's units.
      const t = R.floors[index].tower!;
      const side = frontSide(records.yaw);
      const edge = edgeOf(t, side);
      const at = (k: number) =>
        project(
          rm,
          [edge.start[0] + side.along[0] * k, 0, edge.start[1] + side.along[1] * k],
          RW,
          RH,
        )!;
      // From its start, the foundation's left corner.
      const [p0, p1] = [at(0), at(PLAN_SCALE)];
      const scale = Math.min(MOST_SCALE, Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) / PLAN_UNIT);
      expect(n!.scale).toBeCloseTo(scale, 2);
    }
    // No drawn record's name meets another drawn name; an area's or a
    // capability's name gives way only where a featured name lies.
    const quad = ({
      name: n,
      block: b,
    }: {
      name: ScreenName;
      block: ReturnType<typeof blockOf>;
    }) => [
      onScreen(n, b.x0, b.y0),
      onScreen(n, b.x1, b.y0),
      onScreen(n, b.x1, b.y1),
      onScreen(n, b.x0, b.y1),
    ];
    for (let i = 0; i < drawn.length; i += 1)
      for (let j = i + 1; j < drawn.length; j += 1) {
        const [a, b] = [drawn[i], drawn[j]];
        if (a.name.kind !== "record" && b.name.kind !== "record") continue;
        expect(meet(quad(a), quad(b))).toBe(false);
      }
    const plainNames = recordsNamed().filter(({ name: n }) => n.kind !== "record");
    const kept = drawn.filter(({ name: n }) => n.kind !== "record");
    const featured = drawn.filter(({ name: n }) => n.featured);
    const gone = plainNames.filter(
      (p) => !kept.some(({ name: n }) => n.place === p.name.place && n.index === p.name.index),
    );
    expect(gone.filter((p) => featured.some((f) => meet(quad(f), quad(p))))).toEqual(gone);
  });

  it("lets no two names overlap in a dense capability, from every side", () => {
    let records = 0;
    for (const yaw of [0, 0.5, 1.2, 2.5, 3.6, 5]) {
      const c = near(yaw);
      const names = namesApart(
        namesOf(c).map((n) => ({ name: n, block: blockOf(n.kind, n.lines, estimate) })),
      );
      const quads = names.map(({ name: n, block: b }) => [
        onScreen(n, b.x0, b.y0),
        onScreen(n, b.x1, b.y0),
        onScreen(n, b.x1, b.y1),
        onScreen(n, b.x0, b.y1),
      ]);
      // Separated by some side of one of each pair.
      const apart = (a: number[][], b: number[][]) =>
        [a, b].some((poly) =>
          poly.some(([x0, y0], i) => {
            const [x1, y1] = poly[(i + 1) % 4];
            const along = (q: number[][]) => q.map(([x, y]) => (y1 - y0) * x + (x0 - x1) * y);
            const pa = along(a);
            const pb = along(b);
            return Math.max(...pa) < Math.min(...pb) || Math.max(...pb) < Math.min(...pa);
          }),
        );
      const meeting: string[] = [];
      for (let i = 0; i < names.length; i += 1)
        for (let j = i + 1; j < names.length; j += 1) {
          const record = names[i].name.kind === "record" || names[j].name.kind === "record";
          if (record && !apart(quads[i], quads[j]))
            meeting.push(`${names[i].name.full} / ${names[j].name.full}`);
        }
      expect(meeting).toEqual([]);
      records += names.filter((x) => x.name.kind === "record").length;
      // Areas and capabilities keep their names, unless a featured name
      // lies over them.
      const featured = names.filter((x) => x.name.featured);
      const gone = namesOf(c).filter(
        (n) =>
          n.kind !== "record" &&
          !names.some((x) => x.name.place === n.place && x.name.index === n.index),
      );
      const covered = gone.filter((n) => {
        const b = blockOf(n.kind, n.lines, estimate);
        const q = [
          onScreen(n, b.x0, b.y0),
          onScreen(n, b.x1, b.y0),
          onScreen(n, b.x1, b.y1),
          onScreen(n, b.x0, b.y1),
        ];
        return featured.some((f) => meet(quads[names.indexOf(f)], q));
      });
      expect(covered).toEqual(gone);
    }
    expect(records).toBeGreaterThan(6);
  });

  it("leaves a record's name out where it is too small to read, as from far", () => {
    // Far enough that a capability's name still reads and a record's would not.
    const reading = 0.65;
    const dist = (SIZE.h * PLAN_SCALE) / (2 * Math.tan(VIEW.half) * PLAN_UNIT * reading);
    const far = { ...homeCamera(th.dist, false, th.at), dist };
    expect(namesOf(far).some((n) => n.kind === "capability")).toBe(true);
    expect(namesOf(far).some((n) => n.kind === "record")).toBe(false);
    // A name drawn smaller to fit its cell is read at that size: where the
    // whole size reads and a much smaller one would not, only the larger stay.
    const shareOf = (index: number) =>
      recordFit(
        T.floors[index].feature.title || T.floors[index].feature.slug,
        recordRoom(T.floors[index].tower!),
      )?.share ?? 0;
    // Read at the largest share any name is drawn at, a little less.
    const least = Math.max(...T.floors.map((f) => shareOf(f.index))) * 0.98;
    const at = LEAST_PX.record / (PLAN_TYPE.record.size * least);
    const mid = {
      ...near(),
      dist: (SIZE.h * PLAN_SCALE) / (2 * Math.tan(VIEW.half) * PLAN_UNIT * at),
    };
    const named = namesOf(mid).filter((x) => x.kind === "record");
    expect(named.length).toBeGreaterThan(0);
    for (const n of named) expect(shareOf(n.index)).toBeGreaterThanOrEqual(least - 1e-9);
    // The precondition: some tower's name would be drawn smaller than that.
    expect(T.floors.some((f) => shareOf(f.index) > 0 && shareOf(f.index) < least)).toBe(true);
    // At "Records" every name that fits is drawn, however small.
    const every = namesOnScreen(T, mid, viewProjection(mid, SIZE.w / SIZE.h), SIZE.w, SIZE.h, {
      capabilities: true,
      records: true,
      everyFitted: true,
    }).filter((x) => x.kind === "record");
    expect(every.length).toBeGreaterThan(named.length);
    expect(every.some((n) => shareOf(n.index) < least)).toBe(true);
  });

  it("passes over only towers whose names the view would not show", () => {
    // A city as large as a real registry, seen from many places close up.
    const R = buildWorld(DOMAINS, FEATURES, "tests", "towers");
    const [w, h] = [1200, 600];
    let named = 0;
    const lost: string[] = [];
    for (const dist of [nearestDist(R), 8, 20])
      for (const pitch of [VIEW.minPitch, 0.6])
        for (const yaw of [VIEW.yaw, VIEW.yaw + 2.5])
          for (let tx = -30; tx <= 30; tx += 10)
            for (let tz = -40; tz <= 40; tz += 10) {
              const c: Camera = { ...homeCamera(dist), tx, tz, pitch, yaw, home: undefined };
              const m = viewProjection(c, w / h);
              const opts = { capabilities: false, records: true };
              const culled = namesOnScreen(R, c, m, w, h, opts);
              const every = namesOnScreen(R, c, m, w, h, { ...opts, cull: false });
              named += every.length;
              for (const n of every)
                if (!culled.some((x) => x.index === n.index))
                  lost.push(`${n.full} at ${n.x},${n.y} from ${dist},${pitch},${tx},${tz}`);
            }
    expect(named).toBeGreaterThan(100);
    expect(lost.slice(0, 5)).toEqual([]);
  });

  it("passes over no tower whose name reaches into the view from beyond its edges, close up", () => {
    // Close up and low, the names are large beside their cells: from its
    // tower's left corner a name reaches along its edge past the middle of
    // the cell, while the cell itself may lie well off the view.
    const [w, h] = [900, 450];
    let named = 0;
    const lost: string[] = [];
    // Very low and close, looking along rows of towers whose names start
    // just off the left side of the view.
    for (const dist of [0.6, 1])
      for (let tx = 6; tx <= 16; tx += 1.5)
        for (const tz of [-34, -10, 17]) {
          const yaw = 0.8;
          const c: Camera = { ...homeCamera(dist), tx, tz, pitch: 0.15, yaw, home: undefined };
          const m = viewProjection(c, w / h);
          const opts = { capabilities: false, records: true, everyFitted: true };
          const every = namesOnScreen(R, c, m, w, h, { ...opts, cull: false });
          // Only names that start or end beyond the view's sides.
          const edge = every.filter((n) => n.x < 0 || n.x > w - 60);
          if (!edge.length) continue;
          const culled = namesOnScreen(R, c, m, w, h, opts);
          for (const n of edge) {
            named += 1;
            if (!culled.some((x) => x.index === n.index))
              lost.push(`${n.full} at ${n.x},${n.y} from ${dist},${tx},${tz}`);
          }
        }
    expect(named).toBeGreaterThan(20);
    expect(lost.slice(0, 5)).toEqual([]);
  });

  it("keeps a tower's name while its start is on the screen, panned to the right edge", () => {
    const c0 = near(0, 0.6);
    const m0 = viewProjection(c0, SIZE.w / SIZE.h);
    const first = namesOnScreen(T, c0, m0, SIZE.w, SIZE.h, {
      capabilities: false,
      records: true,
    })[0];
    expect(first).toBeDefined();
    // Pan in small steps until its start passes the right edge.
    let c = c0;
    let steps = 0;
    for (; steps < 400; steps += 1) {
      const m = viewProjection(c, SIZE.w / SIZE.h);
      const names = namesOnScreen(T, c, m, SIZE.w, SIZE.h, {
        capabilities: false,
        records: true,
      });
      const n = names.find((x) => x.index === first.index);
      const every = namesOnScreen(T, c, m, SIZE.w, SIZE.h, {
        capabilities: false,
        records: true,
        cull: false,
      }).find((x) => x.index === first.index);
      // The same as without passing towers over, all the way.
      expect(n).toEqual(every);
      if (!every) break;
      c = pan(c, -4, 0, T);
    }
    expect(steps).toBeGreaterThan(5);
  });

  it("neither adds nor removes a record's name inside the view when the camera pans", () => {
    const c = near(0.3, 0.5);
    const id = (n: ScreenName) => `${n.place}${n.index}`;
    const middle = (n: ScreenName) =>
      n.x > 100 && n.x < SIZE.w - 100 && n.y > 100 && n.y < SIZE.h - 100;
    const before = namesOf(c).filter((n) => n.kind === "record");
    expect(before.filter(middle).length).toBeGreaterThan(0);
    for (const [dx, dy] of [
      [40, 0],
      [-30, 25],
    ]) {
      const after = namesOf(pan(c, dx, dy, T)).filter((n) => n.kind === "record");
      const had = new Set(before.map(id));
      const has = new Set(after.map(id));
      expect(after.filter(middle).filter((n) => !had.has(id(n)))).toEqual([]);
      expect(before.filter(middle).filter((n) => !has.has(id(n)))).toEqual([]);
    }
  });

  it("lays a record's name on the ground, under the towers in front, and leaves the pointer to the city", () => {
    let open = 0;
    const seen: boolean[] = [];
    // Low and steep: the first with towers in front, the second over open ground.
    for (const c of [near(0, 0.35), near(0, 1.1, 0.2)]) {
      const view = { c, matrix: viewProjection(c, SIZE.w / SIZE.h), ...SIZE };
      const names = namesOf(c).filter((n) => n.kind === "record");
      expect(names.length).toBeGreaterThan(0);
      seen.push(
        ...names.map((n) => {
          const block = blockOf(n.kind, n.lines, estimate);
          const corners = cornersOf(n, block, view)!;
          // Its depth is the ground's: as deep in its middle as its corners on average.
          const mx = (block.x0 + block.x1) / 2;
          const my = (block.y0 + block.y1) / 2;
          const middle = cornersOf(n, { x0: mx, y0: my, x1: mx, y1: my }, view)![0][2];
          expect(middle).toBeCloseTo(corners.reduce((sum, q) => sum + q[2], 0) / 4, 5);
          // Where its letters can be seen, the pointer finds no name there: a
          // click is the city's. An area's name in the same place would be found.
          const v = (-PLAN_TYPE.record.size * 0.95) / 2;
          for (const k of [0.05, 0.5, 0.95]) {
            const [x, y] = onScreen(n, block.x0 + (block.x1 - block.x0) * k, v);
            expect(nameAt(T, [{ name: n, block }], view, x, y)).toBeNull();
            if (nameAt(T, [{ name: { ...n, place: "district" }, block }], view, x, y)) open += 1;
          }
          return nameSeen(T, n, block, view);
        }),
      );
    }
    expect(open).toBeGreaterThan(0);
    // Low over a dense block, the towers in front cover some names whole.
    expect(seen.some((x) => !x)).toBe(true);
  });
});
