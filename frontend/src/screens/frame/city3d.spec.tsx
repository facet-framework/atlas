import { StrictMode, useState } from "react";
import { act, fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  renderInEnglish as render,
  renderInEnglish as renderEnglish,
  renderInGerman,
} from "../testing";
import en from "../../i18n/locales/en.json";
import de from "../../i18n/locales/de.json";
import { City3D } from "./City3D";
import { ProductPage, type ProductPageProps } from "./ProductPage";
import type { RecordScenario } from "../records/RecordDetailsPage";
import { DOMAINS, FEATURES } from "./data.spec-support";
import * as scene3d from "./scene3d";
import { createNameLayer } from "./nameLayer3d";
import * as names3d from "./names3d";
import { STOREY_COLOURS, UNMEASURED_COLOUR } from "./storeyLens";
import { cityMix, oklchOf } from "./cityColour";
import { webglAvailable } from "./webgl";
import type { DomainView, FeatureView } from "./model";
import {
  FIT_HEIGHT,
  PLATE,
  VIEW,
  between,
  buildWorld,
  countStates,
  farDistance,
  drawnWindows,
  fitDistance,
  groundAt,
  hitBox,
  homeCamera,
  homeDistance,
  pinBox,
  recordsDistance,
  roofOf,
  pinsOf,
  controlBoxes,
  levelOf,
  meshOf,
  orbit,
  paletteOf,
  pan,
  parseColour,
  pathOf,
  pick,
  scenarioAt,
  storeyAt,
  chosenAt,
  placeAtCentre,
  probeFloor,
  project,
  rayAt,
  SURFACE,
  viewOfPlace,
  clearOfBuildings,
  viewProjection,
  eyeOf,
  axesOf,
  windowColour,
  windowSpots,
  windowRow,
  windowRowGlsl,
  STOREY_HEIGHT,
  WINDOW,
  windowsOf,
  zoomAt,
  zoomFocus,
  zoomTo,
  wheelAnchor,
  wheelZoom,
  type WheelGesture,
  nearestDist,
  TOWER_STOREY_SHARE,
  WHEEL_GESTURE,
  anchorAt,
  buildingMedian,
  detailOf,
  DETAIL_BAND,
  medianOf,
  medianTint,
  storeyValue,
  shareOf,
  PLAN_FLOOR,
  PLAN_SCALE,
  CITY_STRIDE,
  driftAndMedia,
  mediaCounts,
  PLAN_UNTIL,
  TOWER_STOREY,
  towerGrid,
  RECORDS_PITCH,
  flatOf,
  floorBox,
  homeView,
  planTint,
  type Camera,
  type World,
  type Palette,
  type Rgb,
  type Vec3,
} from "./scene3d";
import { layoutCity, RECORD_STEP } from "./city";

/** A WebGL context that draws nothing and remembers what it was asked. ------------------------- */

function fakeGl() {
  const calls: string[] = [];
  /** Every call the generic stand-in answered, with its arguments. */
  const log: [string, unknown[]][] = [];
  const lose = jest.fn();
  const uniform3fv = jest.fn();
  const uniformMatrix4fv = jest.fn();
  const drawArrays = jest.fn(() => calls.push("drawArrays"));
  const fixed: Record<string, unknown> = {
    getProgramParameter: () => true,
    getAttribLocation: () => 0,
    getUniformLocation: (_program: unknown, name: string) => name,
    uniform3fv,
    uniformMatrix4fv,
    drawArrays,
    isContextLost: () => false,
    getExtension: () => ({ loseContext: lose }),
  };
  const gl = new Proxy(
    {},
    {
      get(_, key: string) {
        if (key in fixed) return fixed[key];
        if (/^[A-Z_0-9]+$/.test(key)) return 0;
        return (...args: unknown[]) => {
          calls.push(key);
          log.push([key, args]);
          return {};
        };
      },
    },
  );
  return { gl, calls, log, lose, uniform3fv, uniformMatrix4fv, drawArrays };
}

function withGl() {
  const fake = fakeGl();
  const spy = jest
    .spyOn(HTMLCanvasElement.prototype, "getContext")
    .mockImplementation(() => fake.gl as unknown as RenderingContext);
  return { ...fake, spy };
}

/** Lets the frame that was asked for run. */
async function frame() {
  await act(async () => {
    await new Promise<void>((r) => requestAnimationFrame(() => r()));
  });
}

/** Gives the canvas the size a browser would give it. */
function size(canvas: HTMLCanvasElement, w = 800, h = 400) {
  Object.defineProperty(canvas, "clientWidth", { configurable: true, value: w });
  Object.defineProperty(canvas, "clientHeight", { configurable: true, value: h });
  canvas.getBoundingClientRect = () =>
    ({ left: 0, top: 0, width: w, height: h, right: w, bottom: h, x: 0, y: 0 }) as DOMRect;
}

afterEach(() => jest.restoreAllMocks());

/** jsdom has no PointerEvent, and the generic event it falls back to carries no
 * coordinates. A browser's pointer event is a mouse event with an id and a type. */

beforeAll(() => {
  if (!window.PointerEvent) {
    class Pointer extends MouseEvent {
      pointerId: number;
      pointerType: string;
      constructor(type: string, init: PointerEventInit = {}) {
        super(type, init);
        this.pointerId = init.pointerId ?? 0;
        this.pointerType = init.pointerType ?? "mouse";
      }
    }
    window.PointerEvent = Pointer as unknown as typeof PointerEvent;
  }
});

/** A small city with known scenario states. --------------------------------------------------- */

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

const feature = (id: string, extra: Partial<FeatureView>): FeatureView => {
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
    scenarios: 0,
    proven: 0,
    anchors: 0,
    tests: 0,
    drift: 0,
    knowledgeOpen: 0,
    scenarioTestFiles: [],
    ...extra,
  };
};

const F: FeatureView[] = [
  feature("shop/cart/add", {
    scenarios: 4,
    proven: 2,
    scenarioStates: ["proven", "open", "unbacked", "proven"],
  }),
  feature("shop/cart/remove", { scenarios: 2, proven: 2, mosaic: [true, true] }),
  feature("shop/pay/card", { scenarios: 3, proven: 1, lifecycle: "planned" }),
  feature("ops/log/ship", { scenarios: 1, proven: 0, lifecycle: "deprecated" }),
];

const W = buildWorld(D, F);

describe("the 3D city as data", () => {
  it("gives a record one window per scenario, coloured by the scenario's state", () => {
    // Per-scenario states win, in the record's order.
    expect(windowsOf(F[0])).toEqual(["proven", "open", "unbacked", "proven"]);
    // Proven flags are the next best source.
    expect(windowsOf(F[1])).toEqual(["proven", "proven"]);
    // Only counts: the proven ones first, the rest open.
    expect(windowsOf(F[2])).toEqual(["proven", "open", "open"]);
    // A list of the wrong length is not trusted.
    expect(windowsOf({ ...F[0], scenarioStates: ["proven"] })).toEqual([
      "proven",
      "proven",
      "open",
      "open",
    ]);
    expect(countStates(windowsOf(F[0]))).toEqual({ proven: 2, unbacked: 1, open: 1 });
    // Drawn along the storey grouped by state: proven, unbacked, open.
    expect(drawnWindows(windowsOf(F[0]))).toEqual(["proven", "proven", "unbacked", "open"]);
    const p = paletteOf(
      (name) =>
        ({
          "--t-bg-sunken": "#ffffff",
          "--t-intent-ok": "#1f8a5b",
          "--t-intent-warn": "#c4501c",
          "--t-fg-muted": "#6b7386",
        })[name] ?? "",
    );
    expect(windowColour(p, "proven")).toEqual([31, 138, 91]);
    expect(windowColour(p, "open")).toEqual([196, 80, 28]);
    expect(windowColour(p, "unbacked")).toEqual([107, 115, 134]);
  });

  it("makes an area a district, a capability a building and a record a storey", () => {
    expect(W.districts.map((d) => d.id)).toEqual(["shop", "ops"]);
    expect(W.buildings.map((b) => b.key)).toEqual(["shop/cart", "shop/pay", "ops/log"]);
    const cart = W.buildings[0];
    expect(cart.floors.map((i) => W.floors[i].feature.id)).toEqual([
      "shop/cart/add",
      "shop/cart/remove",
    ]);
    expect(cart.floors.map((i) => W.floors[i].level)).toEqual([0, 1]);
    // A building is one storey per record tall.
    expect(cart.top).toBeCloseTo(PLAN_FLOOR + 2 * STOREY_HEIGHT);
    expect(W.floors.map((f) => f.kind)).toEqual(["active", "active", "planned", "deprecated"]);
    expect(W.districts[0]).toMatchObject({ records: 3, scenarios: 9, proven: 5 });
    // The plates and blocks are the plan's layout, larger by PLAN_SCALE.
    const plan = layoutCity(D, F);
    W.districts.forEach((d, i) => {
      expect(d.x1 - d.x0).toBeCloseTo(plan.districts[i].w * PLAN_SCALE);
      expect(d.z1 - d.z0).toBeCloseTo(plan.districts[i].d * PLAN_SCALE);
    });
    for (const b of W.buildings) {
      const d = W.districts[b.district];
      const block = plan.blocks.find((x) => x.key === b.key)!;
      expect(b.lot.x1 - b.lot.x0).toBeCloseTo(block.w * PLAN_SCALE);
      expect(b.lot.x0 - d.x0).toBeCloseTo((block.x - plan.districts[b.district].x) * PLAN_SCALE);
      // The building stands in the middle of its block, inside it.
      expect(b.x0).toBeGreaterThan(b.lot.x0);
      expect(b.x1).toBeLessThan(b.lot.x1);
      expect(b.z0).toBeGreaterThan(b.lot.z0);
      expect(b.z1).toBeLessThan(b.lot.z1);
      expect((b.x0 + b.x1) / 2).toBeCloseTo((b.lot.x0 + b.lot.x1) / 2);
      expect((b.z0 + b.z1) / 2).toBeCloseTo((b.lot.z0 + b.lot.z1) / 2);
      expect(b.lot.x0).toBeGreaterThanOrEqual(d.x0);
      expect(b.lot.x1).toBeLessThanOrEqual(d.x1);
    }
    // Each record is a storey of its building, from the ground up.
    for (const f of W.floors) {
      const b = W.buildings[f.building];
      const [lo, hi] = floorBox(W, f.index);
      [b.x0, PLAN_FLOOR + f.level * STOREY_HEIGHT, b.z0].forEach((v, i) =>
        expect(lo[i]).toBeCloseTo(v),
      );
      [b.x1, PLAN_FLOOR + (f.level + 1) * STOREY_HEIGHT, b.z1].forEach((v, i) =>
        expect(hi[i]).toBeCloseTo(v),
      );
    }
    expect(W.height).toBeCloseTo(PLAN_FLOOR + 2 * STOREY_HEIGHT);
    expect(buildWorld(D, F).buildings[1]).toEqual(W.buildings[1]);
    expect(pathOf(W, null)).toBe("");
    expect(pathOf(W, { kind: "district", index: 1 })).toBe("ops");
    expect(pathOf(W, { kind: "floor", index: 0 })).toBe("shop/cart/add");
  });

  it("stands one building per capability, however many records it has", () => {
    // An area of four capabilities, as the Atlas registry has, with three to
    // nineteen records each.
    const caps = ["coverage", "records", "search", "wiki"];
    const atlas = buildWorld(
      [
        {
          ...D[0],
          id: "registry",
          capabilities: caps.map((id) => ({ id, title: id, purpose: "", cls: "core" as const })),
        },
      ],
      caps.flatMap((cap, i) =>
        Array.from({ length: [3, 7, 12, 19][i] }, (_, k) =>
          feature(`registry/${cap}/r${k}`, { scenarios: 1 + (k % 3) }),
        ),
      ),
    );
    expect(atlas.buildings).toHaveLength(4);
    expect(atlas.buildings.map((b) => b.floors.length)).toEqual([3, 7, 12, 19]);
    for (const b of atlas.buildings) {
      expect(b.top).toBeCloseTo(PLAN_FLOOR + b.floors.length * STOREY_HEIGHT);
      // Slender but readable: every side at least a window row wide, and a
      // tall building no wider than a few storeys are high.
      expect(b.x1 - b.x0).toBeGreaterThanOrEqual(2);
      expect(b.x1 - b.x0).toBeLessThanOrEqual(6 + 1e-9);
    }
    // Every vertex of the city belongs to a plate, a block or one of the
    // four buildings: no tower of its own for a record.
    const mesh = meshOf(atlas);
    const owners = new Set<number>();
    for (let i = 0; i < mesh.length; i += CITY_STRIDE)
      if (mesh[i + 9] >= 0) owners.add(mesh[i + 8]);
    expect([...owners].sort()).toEqual([0, 1, 2, 3]);
  });

  it("builds the city once, twenty-five floats per vertex, every record a storey of its building", () => {
    const tint: Rgb = [0.1, 0.2, 0.3];
    const mesh = meshOf(W, () => tint);
    expect(mesh.length % CITY_STRIDE).toBe(0);
    const vertices = mesh.length / CITY_STRIDE;
    // Ground, a plate per district, a block per capability, and a storey per
    // record (four sides each), with one roof on each building's top storey.
    const plates = 2 * 5 * 6;
    const lots = 3 * 5 * 6;
    const roofs = W.buildings.filter((x) => x.floors.length).length;
    expect(roofs).toBeLessThan(W.floors.length);
    expect(vertices).toBe(6 + plates + lots + (4 * 4 + roofs) * 6);
    // The plates come first, then the blocks; nothing lies hidden under a plate.
    expect(mesh[6 * CITY_STRIDE + 12]).toBe(SURFACE.plate);
    for (let i = 0; i < mesh.length; i += CITY_STRIDE) expect(mesh[i + 12]).not.toBe(SURFACE.kerb);
    expect(mesh[(6 + plates) * CITY_STRIDE + 12]).toBe(SURFACE.lot);
    // A storey's vertices carry its windows: four, two proven, one unbacked;
    // its first vertex stands at the foot of its building, in its colour.
    const first = (6 + plates + lots) * CITY_STRIDE;
    expect([...mesh.slice(first + 12, first + 16)]).toEqual([3, 4, 2, 1]);
    const b = W.buildings[0];
    const round = (v: number) => Math.round(v * 1000) / 1000;
    expect([...mesh.slice(first, first + 3)].map(round)).toEqual(
      [b.x0, PLAN_FLOOR, b.z1].map(round),
    );
    expect([...mesh.slice(first + 16, first + 19)].map(round)).toEqual(tint);
    // Each vertex knows its face's size, so the windows share the side: the
    // first face is the front, as wide as the building and a storey tall.
    expect(mesh[first + 19]).toBeCloseTo(b.x1 - b.x0);
    expect(mesh[first + 20]).toBeCloseTo(STOREY_HEIGHT);
    expect(mesh[first + 21]).toBe(0);
    // A record with drift marks every vertex of its storey, for the plan's dot.
    const flags = (extra: Partial<FeatureView>) => {
      const one = meshOf(buildWorld(D, [feature("shop/cart/x", extra)]), () => tint);
      return one[one.length - CITY_STRIDE + 21];
    };
    expect(flags({ drift: 1 })).toBe(1);
    expect(flags({ drift: 0 })).toBe(0);
  });

  it("packs a storey's media windows by state beside its drift, for the lighter windows", () => {
    // Four scenarios: proven with media, open with media, proven without, unbacked with.
    const x = feature("shop/cart/x", {
      scenarios: 4,
      proven: 2,
      scenarioStates: ["proven", "open", "proven", "unbacked"],
      scenarioIds: ["a", "b", "c", "d"],
      scenarioMedia: [true, true, false, true],
      drift: 1,
    });
    const world = buildWorld(D, [x]);
    const floor = world.floors[0];
    expect(floor.media).toEqual([true, true, false, true]);
    expect(mediaCounts(floor)).toEqual({ proven: 1, unbacked: 1, open: 1 });
    const packed = driftAndMedia(true, mediaCounts(floor));
    expect(packed).toBe(1 + 2 * (1 + 64 * 1 + 4096 * 1));
    // The shader's decoding: drift in the lowest bit, six bits per state.
    const media = Math.floor(packed / 2);
    expect([
      packed - 2 * media,
      media % 64,
      Math.floor(media / 64) % 64,
      Math.floor(media / 4096),
    ]).toEqual([1, 1, 1, 1]);
    const mesh = meshOf(world);
    expect(mesh[mesh.length - CITY_STRIDE + 21]).toBe(packed);
    // Known only by count, no window carries media.
    expect(
      buildWorld(D, [feature("shop/cart/y", { scenarios: 3, proven: 1 })]).floors[0].media,
    ).toEqual([false, false, false]);
    // A tower's storey is a scenario: the storey of one with media carries a one.
    const towers = meshOf(buildWorld(D, [x], "tests", "towers"));
    const storeys = new Map<number, number>();
    for (let i = 0; i < towers.length; i += CITY_STRIDE)
      if (towers[i + 9] === 0) storeys.set(towers[i + 11], towers[i + 21]);
    expect(
      [...storeys.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => Math.floor(v / 2) % 64),
    ).toEqual([1, 1, 0, 1]);
  });

  it("keeps every building in place and as tall at the start, one step in and close up", () => {
    const home = homeView(W, 2);
    const start = homeCamera(home.dist, false, home.at);
    const farAt = farDistance(W, 2);
    const one = { ...start, dist: home.dist * 0.75 };
    const near = { ...start, ...viewOfPlace(W, { kind: "floor", index: 0 }, home.dist) } as Camera;
    expect(flatOf(start)).toBe(1);
    expect(flatOf(one)).toBeGreaterThan(0);
    expect(flatOf(one)).toBeLessThan(1);
    expect(flatOf(near)).toBe(0);
    expect(levelOf(near.dist, farAt)).toBe("near");
    // "Records" shows the windows, and a click there chooses a storey.
    const records = { ...start, dist: recordsDistance(home.dist, farAt) };
    expect(flatOf(records)).toBe(0);
    expect(levelOf(records.dist, farAt)).toBe("near");
    // The geometry does not depend on the camera: one mesh for every view,
    // and every box the same wherever the camera stands.
    expect(meshOf(W)).toEqual(meshOf(W));
    const boxes = W.floors.map((f) => floorBox(W, f.index));
    // What a click on a building's roof hits is the same building from every
    // view, and close up its top storey.
    const cart = W.buildings[0];
    const aim = (c: Camera, p: [number, number, number]) => {
      const q = project(viewProjection(c, 2), p, 2, 2)!;
      return [q[0] - 1, 1 - q[1]] as [number, number];
    };
    for (const c of [start, one, near]) {
      const [x, y] = aim(c, [cart.cx, cart.top - 0.01, cart.cz]);
      const hit = pick(W, c, farAt, x, y, 2);
      expect(hit).toEqual(
        levelOf(c.dist, farAt) === "near"
          ? { kind: "floor", index: cart.floors[1] }
          : { kind: "building", index: 0 },
      );
      expect(W.floors.map((f) => floorBox(W, f.index))).toEqual(boxes);
    }
  });

  it.each([1, 2, 3, 7])(
    "shares a storey's side among its %i windows, from margin to margin",
    (n) => {
      for (const length of [2, 3.2, 6]) {
        const row = windowRow(n, length);
        const margin = Math.min(WINDOW.margin, length / 4);
        const gap = row.step - row.width;
        expect(row.start).toBeCloseTo(margin);
        expect(gap).toBeGreaterThan(0);
        // The windows and the gaps between them fill the side within its margins.
        expect(n * row.width + (n - 1) * gap).toBeCloseTo(length - 2 * margin);
        expect(row.start + (n - 1) * row.step + row.width).toBeCloseTo(length - margin);
      }
      // Each window takes its share of the side: two about half, three a third.
      expect(windowRow(n, 4).width).toBeGreaterThan((4 - 2 * WINDOW.margin) / n - WINDOW.gap);
      expect(windowRow(n, 4).width).toBeLessThanOrEqual((4 - 2 * WINDOW.margin) / n);
    },
  );

  it("keeps a row of windows sound with no window and with forty on a narrow side", () => {
    // No scenario: one window's room, never a division by zero.
    const none = windowRow(0, 3);
    expect(none.width).toBeCloseTo(3 - 2 * WINDOW.margin);
    expect(Number.isFinite(none.step)).toBe(true);
    const many = windowRow(40, 2.72);
    expect(many.width).toBeGreaterThan(0);
    expect(many.step).toBeGreaterThan(many.width);
    expect(many.start + 39 * many.step + many.width).toBeCloseTo(2.72 - many.start);
  });

  it("gives the shader the same row of windows as windowRow, from the same constants", () => {
    const source = windowRowGlsl();
    // The GLSL, read as arithmetic: its steps give what windowRow gives.
    const body = source
      .slice(source.indexOf("{") + 1, source.lastIndexOf("}"))
      .replace(/float (\w+) =/g, "const $1 =")
      .replace(/\bmin\(/g, "Math.min(")
      .replace(/\bmax\(/g, "Math.max(")
      .replace(/return vec3\((.*)\);/, "return [$1];");
    const run = new Function("count", "len", body) as (c: number, l: number) => number[];
    for (const n of [0, 1, 2, 3, 7, 40])
      for (const length of [0.8, 2, 2.72, 6]) {
        const row = windowRow(n, length);
        const [start, width, step] = run(n, length);
        expect(start).toBeCloseTo(row.start, 9);
        expect(width).toBeCloseTo(row.width, 9);
        expect(step).toBeCloseTo(row.step, 9);
      }
    expect(source).toContain(String(WINDOW.margin));
    expect(source).toContain(String(WINDOW.gap));
  });

  it("lays a storey's windows across the side that faces the camera, in their states' order", () => {
    const c = { ...homeCamera(80), ...viewOfPlace(W, { kind: "floor", index: 0 }) } as Camera;
    const spots = windowSpots(W, c, 0);
    const b = W.buildings[0];
    expect(spots.map((x) => x.state)).toEqual(["proven", "proven", "unbacked", "open"]);
    const y = PLAN_FLOOR + ((WINDOW.bottom + WINDOW.top) / 2) * STOREY_HEIGHT;
    for (const x of spots) {
      expect(x.point[1]).toBeCloseTo(y);
      expect(x.point[0]).toBeGreaterThanOrEqual(b.x0 - 0.01);
      expect(x.point[0]).toBeLessThanOrEqual(b.x1 + 0.01);
      expect(x.point[2]).toBeGreaterThanOrEqual(b.z0 - 0.01);
      expect(x.point[2]).toBeLessThanOrEqual(b.z1 + 0.01);
    }
    // One step apart, along the side.
    const along = spots
      .slice(1)
      .map((x, i) => Math.hypot(x.point[0] - spots[i].point[0], x.point[2] - spots[i].point[2]));
    const row = windowRow(4, b.x1 - b.x0);
    for (const d of along) expect(d).toBeCloseTo(row.step);
  });

  it("colours a record's storey by its share with a test", () => {
    const p = { ...paletteOf(() => ""), ok: [0, 1, 0], warn: [1, 0, 0] } as Palette;
    const tint = (extra: Partial<FeatureView>) =>
      planTint(p, buildWorld(D, [feature("shop/cart/x", extra)]).floors[0]);
    // None with a test is the warning colour, all of them the good one, and
    // in between the plan's OKLCH mix: only a scenario with a test counts, so
    // an unbacked one counts as not tested.
    const near = (a: number[], e: number[]) => a.forEach((v, i) => expect(v).toBeCloseTo(e[i], 3));
    near(tint({ scenarios: 4, proven: 0 }), [1, 0, 0]);
    near(tint({ scenarios: 4, proven: 4 }), [0, 1, 0]);
    near(tint({ scenarios: 4, proven: 3 }), cityMix([1, 0, 0], [0, 1, 0], 0.75));
    expect(tint({ scenarios: 0 })).toEqual(p.faint);
    expect(tint({ scenarios: 2, lifecycle: "planned" })).toEqual(p.planWash);
  });

  it("shows the plan from home and blends into the city as it zooms in or tilts down", () => {
    const home = homeView(W, 2);
    const c = homeCamera(home.dist, false, home.at);
    expect(flatOf(c)).toBe(1);
    expect(flatOf({ ...c, dist: home.dist * 3 })).toBe(1);
    const one = flatOf({ ...c, dist: home.dist * 0.75 });
    expect(one).toBeGreaterThan(0);
    expect(one).toBeLessThan(1);
    expect(flatOf({ ...c, dist: home.dist * PLAN_UNTIL })).toBe(0);
    // Down at the street the plan has given way, whatever the distance.
    expect(flatOf({ ...c, pitch: 0.04 })).toBe(0);
    expect(flatOf({ ...c, home: undefined })).toBe(0);
    // The plan's angle: the city from its front corner at the isometric tilt.
    expect(c.yaw).toBeCloseTo(Math.PI / 4);
    expect(Math.tan(c.pitch)).toBeCloseTo(Math.SQRT1_2);
    // As good as without perspective: a ground axis is drawn as long at the
    // front of the city as at its back, and keeps its size at the target
    // whatever the blend.
    const m = viewProjection(c, 2);
    const length = (x: number, z: number) => {
      const a = project(m, [x, 0, z], 1000, 500)!;
      const b = project(m, [x + 1, 0, z], 1000, 500)!;
      return Math.hypot(b[0] - a[0], b[1] - a[1]);
    };
    expect(length(W.width / 2, W.depth / 2) / length(-W.width / 2, -W.depth / 2)).toBeCloseTo(1, 1);
    const target = (cam: Camera) => {
      const mm = viewProjection(cam, 2);
      const a = project(mm, [cam.tx, 0, cam.tz], 1000, 500)!;
      const b = project(mm, [cam.tx + 1, 0, cam.tz], 1000, 500)!;
      return Math.hypot(b[0] - a[0], b[1] - a[1]);
    };
    expect(target(c) / target({ ...c, home: undefined })).toBeCloseTo(1, 1);
  });

  it("frames the home view as the plan frames itself, centred and with the plan's margin", () => {
    for (const aspect of [3.4, 1, 0.5]) {
      const home = homeView(W, aspect);
      const m = viewProjection(homeCamera(home.dist, false, home.at), aspect);
      const xs: number[] = [];
      const ys: number[] = [];
      for (const d of W.districts)
        for (const x of [d.x0, d.x1])
          for (const z of [d.z0, d.z1]) {
            const q = project(m, [x, 0, z], 2, 2)!;
            xs.push(q[0]);
            ys.push(q[1]);
          }
      // Centred left to right, and inside the view with room to spare.
      expect(Math.min(...xs) + Math.max(...xs)).toBeCloseTo(2, 1);
      expect(Math.min(...xs)).toBeGreaterThan(0);
      expect(Math.max(...ys)).toBeLessThan(2);
      // One side touches the plan's margin: the city is as large as it can be.
      const side = Math.max(1 - Math.min(...xs), Math.max(...ys) - 1);
      expect(side).toBeGreaterThan(0.6);
    }
    expect(homeView(buildWorld([], []), 2).at).toEqual([0, 0, 0]);
  });

  it("projects a known point: the target sits in the middle of the view", () => {
    const c: Camera = { tx: 5, ty: 1, tz: -3, yaw: 0.4, pitch: 0.6, dist: 40 };
    const m = viewProjection(c, 2);
    const mid = project(m, [5, 1, -3], 800, 400)!;
    expect(mid[0]).toBeCloseTo(400, 3);
    expect(mid[1]).toBeCloseTo(200, 3);
    // Up in the world is up on the screen.
    expect(project(m, [5, 4, -3], 800, 400)![1]).toBeLessThan(200);
    // Behind the camera there is nothing to draw.
    const eye = rayAt(c, 0, 0, 2).origin;
    const behind = [eye[0] * 2 - 5, eye[1] * 2 - 1, eye[2] * 2 + 3] as [number, number, number];
    expect(project(m, behind, 800, 400)).toBeNull();
  });

  it("zooms about the pointer: the ground under the cursor stays under it", () => {
    const c = homeCamera(120);
    const world = buildWorld(DOMAINS, FEATURES);
    for (const [nx, ny] of [
      [0.5, -0.3],
      [-0.4, -0.4],
      [0, 0],
    ]) {
      const before = groundAt(rayAt(c, nx, ny, 2))!;
      // The precondition: ground within the city's room.
      expect(Math.abs(before[2])).toBeLessThanOrEqual(world.depth / 2 + 20);
      const z = zoomAt(c, 1.6, nx, ny, 2, world);
      expect(z.dist).toBeCloseTo(120 / 1.6);
      const after = groundAt(rayAt(z, nx, ny, 2))!;
      expect(after[0]).toBeCloseTo(before[0], 6);
      expect(after[2]).toBeCloseTo(before[2], 6);
    }
    // Open ground beyond the city's room holds nothing: the zoom goes about
    // the middle across, at the pointer's height in the view.
    const beyond = groundAt(rayAt(c, -0.7, -0.6, 2))!;
    expect(Math.abs(beyond[2])).toBeGreaterThan(world.depth / 2 + 20);
    expect(zoomFocus(c, -0.7, -0.6, 2, world).nx).toBe(0);
    // The limits hold.
    expect(zoomAt(c, 1000, 0, 0, 2, world).dist).toBe(VIEW.minDist);
    expect(zoomAt(c, 0.001, 0, 0, 2, world).dist).toBe(VIEW.maxDist);
    // Above the horizon there is no ground to hold on to: the zoom holds the
    // point at the target's depth, so the view rises towards it.
    const flat = { ...c, pitch: 0.2, home: undefined };
    const up = zoomAt(flat, 2, 0, 0.99, 2, world);
    expect(up.dist).toBe(c.dist / 2);
    expect(up.ty).toBeGreaterThan(flat.ty);
  });

  it("turns freely but keeps the tilt between its limits; a pan stays near the city", () => {
    const c = homeCamera(100);
    expect(orbit(c, 0, 10_000).pitch).toBe(VIEW.maxPitch);
    expect(orbit(c, 0, -10_000).pitch).toBe(VIEW.minPitch);
    expect(orbit(c, 100, 0).yaw).toBeCloseTo(c.yaw - 100 * VIEW.turnPerPx);
    const far = pan(c, 1e6, 1e6, W);
    expect(Math.abs(far.tx)).toBeLessThanOrEqual(W.width / 2 + 20);
    expect(Math.abs(far.tz)).toBeLessThanOrEqual(W.depth / 2 + 20);
    const small = pan(c, 10, 0, W);
    expect(Math.hypot(small.tx, small.tz)).toBeCloseTo(10 * c.dist * VIEW.panPerPx);
  });

  it("picks by ray the district from far, then the building, then close up the storey", () => {
    const cart = W.buildings[0];
    const home = homeView(W, 2);
    // Far begins beyond the nearest storeys' distance in any city.
    const farAt = Math.max(home.dist, VIEW.nearTo) * 1.3;
    const aspect = 2;
    const aim = (c: Camera, p: [number, number, number]) => {
      const q = project(viewProjection(c, aspect), p, 2, 2)!;
      return [q[0] - 1, 1 - q[1]] as [number, number];
    };
    const plan = homeCamera(home.dist, false, home.at);
    // From home, as the plan, a click on a building chooses its capability.
    const homeAt = { ...plan, dist: VIEW.nearTo * 1.5, home: VIEW.nearTo * 1.5 };
    expect(flatOf(homeAt)).toBe(1);
    expect(levelOf(homeAt.dist, farAt * 3)).toBe("mid");
    const [px, py] = aim(homeAt, roofOf(cart));
    expect(pick(W, homeAt, farAt * 3, px, py, aspect)).toEqual({ kind: "building", index: 0 });
    const far = { ...plan, dist: farAt * 1.2 };
    const shop = W.districts[0];
    const [fx, fy] = aim(far, [(shop.x0 + shop.x1) / 2, shop.height, (shop.z0 + shop.z1) / 2]);
    expect(pick(W, far, farAt, fx, fy, aspect)).toEqual({ kind: "district", index: 0 });
    // Zoomed in, the building, and close up the record of the storey hit.
    const mid = { ...plan, dist: VIEW.nearTo + 5, home: VIEW.nearTo * 3 };
    expect(flatOf(mid)).toBe(0);
    const [mx, my] = aim(mid, roofOf(cart));
    expect(pick(W, mid, farAt + 200, mx, my, aspect)).toEqual({ kind: "building", index: 0 });
    const near = {
      ...plan,
      ...viewOfPlace(W, { kind: "floor", index: cart.floors[0] }, home.dist),
    } as Camera;
    expect(levelOf(near.dist, farAt)).toBe("near");
    expect(flatOf(near)).toBe(0);
    // A window of the lower storey on the side that faces the camera.
    const spots = windowSpots(W, near, cart.floors[0]);
    const [nx, ny] = aim(near, spots[1].point);
    expect(pick(W, near, farAt, nx, ny, aspect)).toEqual({ kind: "floor", index: 0 });
    // Nothing under the pointer: nothing chosen.
    expect(pick(W, plan, farAt, 0.99, 0.99, aspect)).toBeNull();
    expect(pick(W, far, farAt, 0.99, 0.99, aspect)).toBeNull();
  });

  it("hits boxes by ray, and misses beside them", () => {
    const ray = {
      origin: [0, 5, 0] as [number, number, number],
      dir: [0, -1, 0] as [number, number, number],
    };
    expect(hitBox(ray, [-1, 0, -1], [1, 2, 1])).toBeCloseTo(3);
    expect(hitBox(ray, [2, 0, 2], [3, 2, 3])).toBeNull();
    expect(hitBox({ ...ray, dir: [1, 0, 0] }, [2, 4, -1], [3, 6, 1])).toBeCloseTo(2);
    expect(hitBox({ ...ray, dir: [-1, 0, 0] }, [2, 4, -1], [3, 6, 1])).toBeNull();
    expect(groundAt({ origin: [0, 5, 0], dir: [0, 1, 0] })).toBeNull();
  });

  it("fits the whole product into the view, a tall tower only up to a storey limit", () => {
    const d = fitDistance(W, 2);
    const m = viewProjection(homeCamera(d), 2);
    for (const x of [-W.width / 2, W.width / 2])
      for (const z of [-W.depth / 2, W.depth / 2]) {
        const p = project(m, [x, 0, z], 2, 2)!;
        expect(Math.abs(p[0] - 1)).toBeLessThanOrEqual(0.9);
        expect(Math.abs(p[1] - 1)).toBeLessThanOrEqual(0.9);
      }
    // A capability of two hundred records: a building of as many storeys.
    const tower = buildWorld(D, [
      ...F,
      ...Array.from({ length: 200 }, (_, i) => feature(`ops/log/f${i}`, { scenarios: 1 })),
    ]);
    expect(tower.height).toBeGreaterThan(200);
    expect(fitDistance(tower, 2)).toBeLessThan(fitDistance({ ...tower, height: 400 }, 2) + 1);
    expect(FIT_HEIGHT).toBeLessThan(tower.height);
    expect(fitDistance(tower, 2, 0.06, Infinity)).toBeGreaterThan(fitDistance(tower, 2));
    expect(fitDistance({ ...W, width: 1e5 }, 2)).toBe(VIEW.maxDist);
    expect(fitDistance({ ...W, width: 0.01, depth: 0.01, height: 0.01 }, 2, 0.4)).toBe(
      VIEW.minDist,
    );
  });

  it("counts as far only beyond the home view and beyond the view of every storey", () => {
    const tower = buildWorld(D, [
      ...F,
      ...Array.from({ length: 105 }, (_, i) => feature(`ops/log/f${i}`, { scenarios: 1 })),
    ]);
    const whole = fitDistance(tower, 2, 0.06, Infinity);
    expect(levelOf(whole, farDistance(tower, 2))).not.toBe("far");
    expect(levelOf(homeDistance(tower, 2), farDistance(tower, 2))).not.toBe("far");
    expect(farDistance(tower, 2)).toBeLessThan(VIEW.maxDist);
    // From far a district is picked by its tallest building.
    for (const d of tower.districts) {
      const top = Math.max(PLATE, ...d.buildings.map((i) => tower.buildings[i].top));
      expect(d.height).toBe(top);
    }
  });

  /** The home angle, looking at the middle of the buildings, in perspective. */
  const overBuildings = (world: typeof W): Camera => {
    const n = world.buildings.length || 1;
    return {
      ...homeCamera(40),
      tx: world.buildings.reduce((a, b) => a + b.cx, 0) / n,
      tz: world.buildings.reduce((a, b) => a + b.cz, 0) / n,
      home: undefined,
    };
  };

  const crowdOf = () =>
    buildWorld(
      [
        {
          ...D[0],
          capabilities: Array.from({ length: 30 }, (_, i) => ({
            id: `c${i}`,
            title: `Capability ${i}`,
            purpose: "",
            cls: "core",
          })),
        },
      ],
      Array.from({ length: 30 }, (_, i) => feature(`${D[0].id}/c${i}/f`, { scenarios: 1 })),
    );

  it("stands a pin over the middle of its roof, never on another pin, the controls or past the canvas", () => {
    const overlaps = (a: ReturnType<typeof pinBox>, b: ReturnType<typeof pinBox>) =>
      a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
    const crowd = crowdOf();
    for (const [world, width, height, dist] of [
      [W, 1280, 800, 20],
      [crowd, 800, 400, 12],
    ] as const) {
      const c = { ...overBuildings(world), dist };
      const pins = pinsOf(world, c, farDistance(world, width / height), width, height, -1);
      // The precondition: close up, buildings carry pins.
      expect(pins.length).toBeGreaterThan(0);
      const m = viewProjection(c, width / height);
      const boxes = pins.map((spot) => {
        const b = world.buildings[spot.index];
        const roof = project(m, roofOf(b), width, height)!;
        expect([spot.x, spot.y]).toEqual([Math.round(roof[0]), Math.round(roof[1])]);
        return pinBox(spot.x, spot.y, b.title.length + 10);
      });
      for (const [i, box] of boxes.entries()) {
        expect(boxes.slice(i + 1).some((other) => overlaps(box, other))).toBe(false);
        expect(box.x0).toBeGreaterThanOrEqual(0);
        expect(box.x1).toBeLessThanOrEqual(width);
        expect(box.y0).toBeGreaterThanOrEqual(0);
        // As measured in the browser (1440 and 390 wide, page and full
        // screen): Reset and the compass in a row at the foot, 172 by 46
        // pixels from the corner; the map's controls a column 44 by 194.
        const controls = [
          { x0: width - 172, x1: width, y0: height - 46, y1: height },
          { x0: width - 44, x1: width, y0: height - 194, y1: height },
          { x0: Math.max(0, width - 340), x1: width, y0: 0, y1: 64 },
        ];
        for (const control of controls) expect(overlaps(box, control)).toBe(false);
      }
    }
    // A crowd is more than the window can pin side by side.
    const c = { ...overBuildings(crowd), dist: 14 };
    expect(pinsOf(crowd, c, farDistance(crowd, 2), 800, 400, -1).length).toBeLessThan(30);
    // Far beside the city, and from far, nothing has a pin.
    const home = homeDistance(W, 2);
    const away = { ...homeCamera(home), tx: 10_000, tz: 10_000 };
    expect(pinsOf(W, away, farDistance(W, 2), 1280, 800, -1)).toEqual([]);
    const farAt = farDistance(W, 2);
    expect(pinsOf(W, { ...homeCamera(home), dist: farAt * 1.1 }, farAt, 1280, 800, 0)).toEqual([]);
  });

  it("keeps the same pins while the camera pans, pins more as it comes closer, and always the chosen one", () => {
    const crowd = crowdOf();
    const farAt = farDistance(crowd, 2);
    // Only pins well inside the picture: panning brings others in at the
    // edge, and the map's controls stand in the corners.
    const inside = (c: Camera, i: number) => {
      const b = crowd.buildings[i];
      const p = project(viewProjection(c, 2), [b.cx, b.top, b.cz], 1600, 800);
      return !!p && p[0] > 250 && p[0] < 1250 && p[1] > 250 && p[1] < 550;
    };
    let frameOf: Camera[] = [];
    const pins = (c: Camera, chosen = -1) =>
      pinsOf(crowd, c, farAt, 1600, 800, chosen)
        .map((s) => s.index)
        .filter((i) => frameOf.every((k) => inside(k, i)))
        .sort((a, b) => a - b);
    const start = { ...overBuildings(crowd), dist: 40 };
    const moved = [
      [12, 0],
      [-12, 8],
      [0, -12],
    ].map(([dx, dy]) => pan(start, dx, dy, crowd));
    frameOf = [start, ...moved];
    const here = pins(start);
    // The precondition: some buildings carry pins and some, though in the
    // picture, do not.
    expect(here.length).toBeGreaterThan(0);
    const inPicture = crowd.buildings.filter((b) => frameOf.every((k) => inside(k, b.index)));
    expect(here.length).toBeLessThan(inPicture.length);
    for (const c of moved) expect(pins(c)).toEqual(here);
    frameOf = [];
    const home = homeCamera(homeDistance(crowd, 2));
    expect(pins(home)).toEqual([]);
    expect(pins({ ...start, dist: 14 }).length).toBeGreaterThan(here.length);
    // The chosen building has its pin even where its foundation is too small.
    expect(pins(home, 0)).toEqual([0]);
  });

  it("leaves out a pin whose roof stands behind a taller building, but never the chosen one", () => {
    // Two capabilities in one district: a low one, and a tower of 40 records.
    const tall = buildWorld(
      [
        {
          ...D[0],
          capabilities: [
            { id: "low", title: "Low", purpose: "", cls: "core" },
            { id: "tower", title: "Tower", purpose: "", cls: "core" },
          ],
        },
      ],
      [
        feature(`${D[0].id}/low/f`, { scenarios: 1 }),
        ...Array.from({ length: 40 }, (_, i) =>
          feature(`${D[0].id}/tower/f${i}`, { scenarios: 1 }),
        ),
      ],
    );
    const low = tall.buildings.find((b) => b.capability === "low")!;
    const tower = tall.buildings.find((b) => b.capability === "tower")!;
    // The precondition: the tower is far taller than the low building.
    expect(tower.top).toBeGreaterThan(low.top + 20);
    const farAt = farDistance(tall, 2);
    // Look along the line from the tower to the low building, so the tower
    // stands in front: once from that side, once from the other.
    const towards = Math.atan2(tower.cx - low.cx, tower.cz - low.cz);
    const view = (yaw: number, chosen = -1) =>
      pinsOf(
        tall,
        { tx: low.cx, ty: 0, tz: low.cz, yaw, pitch: 0.3, dist: 30 },
        farAt,
        1600,
        800,
        chosen,
      ).map((s) => s.index);
    expect(view(towards + Math.PI)).toContain(low.index);
    expect(view(towards)).not.toContain(low.index);
    expect(view(towards, low.index)).toContain(low.index);
  });

  it("chooses the place in the middle of the view for Enter", () => {
    const home = homeDistance(W, 2);
    const farAt = farDistance(W, 2);
    expect(levelOf(home, farAt)).not.toBe("far");
    const close = {
      ...homeCamera(home),
      ...viewOfPlace(W, { kind: "building", index: 0 }),
    } as Camera;
    expect(placeAtCentre(W, close, farAt)).toEqual({ kind: "building", index: 0 });
    expect(placeAtCentre(W, { ...close, dist: farAt * 1.1 }, farAt)?.kind).toBe("district");
    expect(placeAtCentre(buildWorld([], []), close, farAt)).toBeNull();
  });

  it("picks a district from far where it is drawn, its plate and its buildings", () => {
    const home = homeView(W, 2);
    const farAt = Math.max(home.dist, VIEW.nearTo) * 1.3;
    const aspect = 2;
    const far = { ...homeCamera(home.dist, false, home.at), dist: farAt * 1.2 };
    const shop = W.districts[0];
    const aim = (p: [number, number, number]) => {
      const q = project(viewProjection(far, aspect), p, 2, 2)!;
      return [q[0] - 1, 1 - q[1]] as [number, number];
    };
    // A district is as tall as its tallest building.
    const tallest = shop.buildings
      .map((bi) => W.buildings[bi])
      .reduce((a, b) => (b.top > a.top ? b : a));
    expect(shop.height).toBe(tallest.top);
    const [tx, ty] = aim([tallest.cx, tallest.top - 0.01, tallest.cz]);
    expect(pick(W, far, farAt, tx, ty, aspect)).toEqual({ kind: "district", index: 0 });
    // The empty page above the plate, higher than any building, picks nothing.
    const above = [shop.x0 + 0.05, shop.x1 - 0.05].flatMap((x) =>
      [shop.z0 + 0.05, shop.z1 - 0.05].map(
        (z) => [x, shop.height * 1.5, z] as [number, number, number],
      ),
    );
    const empty = above.filter((p) => {
      const ray = rayAt(far, ...aim(p), aspect);
      return W.districts.every(
        (d) => hitBox(ray, [d.x0, 0, d.z0], [d.x1, d.height, d.z1]) === null,
      );
    });
    expect(empty.length).toBeGreaterThan(0);
    for (const p of empty) expect(pick(W, far, farAt, ...aim(p), aspect)).toBeNull();
  });

  it("flies the short way round, and ends where it was sent", () => {
    const a = homeCamera(100);
    const b = { ...a, yaw: a.yaw + 2 * Math.PI - 0.2, dist: 50 };
    expect(between(a, b, 0)).toEqual(a);
    expect(between(a, b, 1).yaw).toBeCloseTo(a.yaw - 0.2);
    expect(between(a, b, 1).dist).toBe(50);
    expect(between(a, b, 0.5).yaw).toBeCloseTo(a.yaw - 0.1);
  });

  it("reads theme colours, laying a translucent one over the ground", () => {
    expect(parseColour("#fff")).toEqual([1, 1, 1]);
    expect(parseColour("#00000000", [1, 1, 1])).toEqual([1, 1, 1]);
    expect(parseColour("rgb(255, 0, 0)")).toEqual([1, 0, 0]);
    expect(parseColour("rgba(0, 0, 0, 0.5)", [1, 1, 1])).toEqual([0.5, 0.5, 0.5]);
    expect(parseColour("rgb(100% 0% 0%)")).toEqual([1, 0, 0]);
    expect(parseColour("oklch(0.5 0.1 200)")).not.toBeNull();
    expect(parseColour("hsl(200 50% 50%)")).toBeNull();
    expect(parseColour("#12")).toBeNull();
    // The dark mode is the switch the CSS follows, not how dark the ground is:
    // its storeys stand in the floating surface, the light mode's in the surface.
    const tokens = (n: string) =>
      ({ "--t-bg-sunken": "#eceff5", "--t-bg-surface": "#ffffff", "--t-bg-float": "#202430" })[n] ??
      "";
    expect(paletteOf(tokens, true).body).toEqual(parseColour("#202430"));
    expect(paletteOf(tokens).body).toEqual([1, 1, 1]);
    expect(paletteOf(tokens, true).ok).not.toEqual(paletteOf(tokens).ok);
    expect(paletteOf(() => "").bg).toEqual([0.06, 0.07, 0.1]);
  });

  it("finds a storey whose windows show different states, for the browser to check", () => {
    expect(W.floors[probeFloor(W)!].feature.id).toBe("shop/cart/add");
    expect(probeFloor(buildWorld(D, []))).toBeNull();
    const c = { ...homeCamera(80), ...viewOfPlace(W, { kind: "floor", index: 0 }) } as Camera;
    const spots = windowSpots(W, c, 0);
    expect(spots.map((s) => s.state)).toEqual(["proven", "proven", "unbacked", "open"]);
    expect(spots.every((s) => s.visible)).toBe(true);
    // Seen from the other side, the same windows face the camera again.
    const back = windowSpots(W, { ...c, yaw: c.yaw + Math.PI }, 0);
    expect(back.every((s) => s.visible)).toBe(true);
  });
});

/** The component ------------------------------------------------------------------------------ */

function city(extra: Partial<Parameters<typeof City3D>[0]> = {}) {
  const props = {
    domains: D,
    features: F,
    selected: null,
    onSelect: jest.fn(),
    onOpenDomain: jest.fn(),
    onOpenCapability: jest.fn(),
    ...extra,
  };
  return {
    props,
    ...renderEnglish(
      <div data-motion="reduced">
        <City3D {...props} />
      </div>,
    ),
  };
}

const scene = () => screen.getByTestId("city");
const canvasOf = () => scene().querySelector("canvas")!;

describe("City3D", () => {
  it("draws nothing and says so when the browser offers no WebGL", () => {
    city();
    expect(screen.queryByTestId("city")).toBeNull();
    expect(webglAvailable()).toBe(false);
  });

  it("leaves the city for the treemap on the product page once WebGL is lost", async () => {
    withGl();
    render(<ProductPage domains={DOMAINS} features={FEATURES} view="city" />);
    await frame();
    expect(screen.getByTestId("product")).toHaveAttribute("data-view", "city");
    expect(screen.getByRole("radio", { name: /City/ })).not.toHaveAttribute("aria-disabled");
    act(() => {
      canvasOf().dispatchEvent(new Event("webglcontextlost", { cancelable: true }));
    });
    expect(screen.getByTestId("product")).toHaveAttribute("data-view", "treemap");
    expect(screen.getByTestId("treemap")).toBeInTheDocument();
    expect(screen.queryByTestId("city")).toBeNull();
    expect(screen.getByRole("radio", { name: /City/ })).toHaveAttribute("aria-disabled", "true");
  });

  it("brings the city back on the product page when the browser restores WebGL", async () => {
    withGl();
    render(<ProductPage domains={DOMAINS} features={FEATURES} view="city" />);
    await frame();
    const lost = canvasOf();
    act(() => {
      lost.dispatchEvent(new Event("webglcontextlost", { cancelable: true }));
    });
    expect(screen.getByTestId("product")).toHaveAttribute("data-view", "treemap");
    act(() => {
      lost.dispatchEvent(new Event("webglcontextrestored"));
    });
    await frame();
    expect(screen.getByTestId("product")).toHaveAttribute("data-view", "city");
    expect(screen.getByRole("radio", { name: /City/ })).not.toHaveAttribute("aria-disabled");
    expect(canvasOf()).not.toBe(lost);
    expect(webglAvailable()).toBe(true);
  });

  it("draws a real scene, labelled, with a list of everything it draws", async () => {
    const gl = withGl();
    city();
    size(canvasOf());
    await frame();
    expect(gl.calls).toContain("drawArrays");
    expect(scene()).toHaveAttribute("role", "group");
    expect(scene()).toHaveAccessibleName("Product city: 2 areas, 3 capabilities, 4 records");
    const list = within(screen.getByTestId("city-list"));
    const items = list.getAllByRole("listitem").map((li) => li.firstChild?.textContent);
    expect(items).toEqual([
      "Shop: 2 capabilities, 3 records, 55% with a test",
      "Cart: 2 features, 4 with a test, 1 open, 1 unbacked",
      "shop/cart/add: with a test, open, unbacked, with a test",
      "shop/cart/remove: with a test, with a test",
      "Payment: 1 feature, 1 with a test, 2 open",
      "shop/pay/card: with a test, open, open",
      "Operations: 1 capability, 1 record, 0% with a test",
      "Logging: 1 feature, 1 open",
      "ops/log/ship: open",
    ]);
    expect(screen.getByTestId("city-legend")).toHaveTextContent(
      "Storey = feature, window = scenario",
    );
  });

  it("turns, tilts, zooms and resets from the keyboard and the buttons, without flights", async () => {
    withGl();
    city();
    size(canvasOf());
    await frame();
    const yaw = () => Number(scene().getAttribute("data-yaw"));
    const zoom = () => Number(scene().getAttribute("data-zoom"));
    // The precondition: the whole product, from the home angle.
    expect(zoom()).toBe(1);
    expect(yaw()).toBe(Math.round((VIEW.yaw * 180) / Math.PI));
    fireEvent.keyDown(scene(), { key: "ArrowRight" });
    await frame();
    expect(yaw()).toBeLessThan(Math.round((VIEW.yaw * 180) / Math.PI) - 5);
    fireEvent.keyDown(scene(), { key: "+" });
    await frame();
    expect(zoom()).toBeGreaterThan(1);
    fireEvent.keyDown(scene(), { key: "ArrowUp", shiftKey: true });
    fireEvent.keyDown(scene(), { key: "ArrowDown" });
    fireEvent.keyDown(scene(), { key: "-" });
    fireEvent.keyDown(scene(), { key: "0" });
    await frame();
    expect(zoom()).toBe(1);
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    await frame();
    expect(zoom()).toBeCloseTo(1.33, 2);
    fireEvent.click(screen.getByRole("button", { name: "Zoom out" }));
    await frame();
    expect(zoom()).toBe(1);
    const before = yaw();
    fireEvent.click(screen.getByRole("button", { name: "Turn right" }));
    await frame();
    expect(yaw()).toBe(before - 45);
    fireEvent.click(screen.getByRole("button", { name: "Turn left" }));
    await frame();
    expect(yaw()).toBe(before);
    fireEvent.click(screen.getByRole("radio", { name: "Areas" }));
    await frame();
    expect(scene()).toHaveAttribute("data-level", "far");
    fireEvent.click(screen.getByRole("radio", { name: "Records" }));
    await frame();
    expect(scene()).toHaveAttribute("data-level", "near");
    // The close-up looks at the storeys from the side.
    expect(Number(scene().getAttribute("data-pitch"))).toBe(
      Math.round((RECORDS_PITCH * 180) / Math.PI),
    );
    fireEvent.click(screen.getByRole("radio", { name: "Capabilities" }));
    await frame();
    expect(scene()).toHaveAttribute("data-level", "mid");
    fireEvent.click(screen.getByRole("button", { name: "Reset" }));
    await frame();
    expect(zoom()).toBe(1);
    // A key the city does not use passes through.
    const other = fireEvent.keyDown(scene(), { key: "x" });
    expect(other).toBe(true);
  });

  it("lets a building in front of an area's name take its clicks, wheel and drags", async () => {
    withGl();
    // Tall buildings, seen as the city, stand in front of the names behind them.
    const areas: DomainView[] = ["north", "east", "south", "west", "centre", "edge"].map((id) => ({
      id,
      title: `Area ${id}`,
      purpose: "",
      cls: "core",
      team: "t",
      capabilities: [
        { id: "a", title: "A", purpose: "", cls: "core" },
        { id: "b", title: "B", purpose: "", cls: "core" },
      ],
    }));
    const tall = areas.flatMap((d) =>
      d.capabilities.flatMap((cap) =>
        Array.from({ length: 30 }, (_, i) =>
          feature(`${d.id}/${cap.id}/r${i}`, { scenarios: 1, proven: 1 }),
        ),
      ),
    );
    const { props } = city({ domains: areas, features: tall });
    size(canvasOf(), 600, 300);
    await frame();
    // Zoomed in until the plan has given way to the city.
    const toCity = async () => {
      for (let i = 0; i < 12 && scene().getAttribute("data-flat") !== "0"; i += 1) {
        act(() => {
          scene().dispatchEvent(
            new WheelEvent("wheel", {
              deltaY: -120,
              clientX: 800,
              clientY: 400,
              bubbles: true,
              cancelable: true,
            }),
          );
        });
        await frame();
      }
      expect(scene()).toHaveAttribute("data-flat", "0");
    };
    await toCity();
    const hover = (x: number, y: number) =>
      fireEvent.pointerMove(scene(), {
        pointerId: 9,
        pointerType: "mouse",
        clientX: x,
        clientY: y,
      });
    // Points along each area's name, from its text over the scene: where the
    // scene finds the name, and where a building in front of it shows its tip.
    const sample = () => {
      let named: [number, number, string] | null = null;
      let covered: [number, number] | null = null;
      for (const text of screen.queryAllByTestId(/^city-area-/)) {
        const m = /translate\(([-\d.]+) ([-\d.]+)\) rotate\(([-\d.]+)\) scale\(([-\d.]+)\)/.exec(
          text.getAttribute("transform") ?? "",
        )!;
        const [x, y, angle, k] = m.slice(1).map(Number);
        const a = (angle * Math.PI) / 180;
        for (let u = 2; u < (text.textContent ?? "").length * 8; u += 3) {
          const v = -5;
          const px = x + k * (u * Math.cos(a) - v * Math.sin(a));
          const py = y + k * (u * Math.sin(a) + v * Math.cos(a));
          hover(px, py);
          if (scene().style.cursor === "pointer")
            named ??= [px, py, text.getAttribute("data-testid")!];
          else if (screen.queryByTestId("city-tip")) covered ??= [px, py];
        }
      }
      return { named, covered };
    };
    // Turned round the city until a building stands in front of part of a name.
    let found = sample();
    for (let turn = 1; turn < 8 && !(found.named && found.covered); turn += 1) {
      fireEvent.click(screen.getByRole("button", { name: "Turn left" }));
      await frame();
      found = sample();
    }
    const { named, covered } = found;
    expect(named).not.toBeNull();
    expect(covered).not.toBeNull();
    // A click where the name can be seen opens its area, as the plan's name does.
    const [nx, ny, id] = named!;
    fireEvent.pointerDown(scene(), { pointerId: 1, button: 0, clientX: nx, clientY: ny });
    fireEvent.pointerUp(scene(), { pointerId: 1, button: 0, clientX: nx, clientY: ny });
    expect(props.onOpenDomain).toHaveBeenCalledWith(id.replace("city-area-", ""));
    (props.onOpenDomain as jest.Mock).mockClear();
    const [cx, cy] = covered!;
    // A click there chooses the building, not the area.
    fireEvent.pointerDown(scene(), { pointerId: 1, button: 0, clientX: cx, clientY: cy });
    fireEvent.pointerUp(scene(), { pointerId: 1, button: 0, clientX: cx, clientY: cy });
    await frame();
    expect(props.onOpenDomain).not.toHaveBeenCalled();
    expect(scene().getAttribute("data-chosen")).not.toBe("");
    // The wheel there zooms, and a drag from there turns the city.
    const zoom = Number(scene().getAttribute("data-zoom"));
    const wheel = new WheelEvent("wheel", {
      deltaY: -300,
      clientX: cx,
      clientY: cy,
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      scene().dispatchEvent(wheel);
    });
    await frame();
    expect(Number(scene().getAttribute("data-zoom"))).toBeGreaterThan(zoom);
    const yaw = scene().getAttribute("data-yaw");
    fireEvent.pointerDown(scene(), { pointerId: 1, button: 0, clientX: cx, clientY: cy });
    fireEvent.pointerMove(scene(), { pointerId: 1, clientX: cx + 60, clientY: cy });
    fireEvent.pointerUp(scene(), { pointerId: 1, clientX: cx + 60, clientY: cy });
    await frame();
    expect(scene().getAttribute("data-yaw")).not.toBe(yaw);
    expect(props.onOpenDomain).not.toHaveBeenCalled();
  });

  it("zooms with the wheel and keeps the page where it is", async () => {
    withGl();
    city();
    size(canvasOf());
    await frame();
    const wheel = new WheelEvent("wheel", {
      deltaY: -300,
      clientX: 400,
      clientY: 200,
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      scene().dispatchEvent(wheel);
    });
    await frame();
    expect(wheel.defaultPrevented).toBe(true);
    expect(Number(scene().getAttribute("data-zoom"))).toBeGreaterThan(1);
  });

  it("chooses a capability by its building, then close up a record by its storey; a drag only turns", async () => {
    withGl();
    const { props } = city();
    size(canvasOf());
    await frame();
    const probe = () => JSON.parse(scene().getAttribute("data-probe")!);
    const click = (x: number, y: number) => {
      fireEvent.pointerDown(scene(), { pointerId: 1, button: 0, clientX: x, clientY: y });
      fireEvent.pointerUp(scene(), { pointerId: 1, button: 0, clientX: x, clientY: y });
    };
    let p = probe();
    // From home the city looks as the plan: the probe aims at a building.
    expect(scene()).toHaveAttribute("data-flat", "1");
    expect(p.path).toBe("shop/cart");
    // A drag from the building turns the city and chooses nothing.
    const yaw = scene().getAttribute("data-yaw");
    fireEvent.pointerDown(scene(), { pointerId: 1, button: 0, clientX: p.x, clientY: p.y });
    fireEvent.pointerMove(scene(), { pointerId: 1, clientX: p.x + 60, clientY: p.y });
    fireEvent.pointerUp(scene(), { pointerId: 1, clientX: p.x + 60, clientY: p.y });
    await frame();
    expect(scene().getAttribute("data-yaw")).not.toBe(yaw);
    expect(scene()).toHaveAttribute("data-chosen", "");
    fireEvent.keyDown(scene(), { key: "0" });
    await frame();
    p = probe();
    click(p.x, p.y);
    await frame();
    // The click chooses the capability, chooses no record, and the view goes
    // close to its building, where the plan has given way to the city.
    expect(props.onSelect).not.toHaveBeenCalled();
    expect(scene()).toHaveAttribute("data-chosen", "shop/cart");
    expect(scene()).toHaveAttribute("data-level", "near");
    await frame();
    await frame();
    // Close up, a click on a storey chooses its record.
    p = probe();
    expect(p.path).toBe("shop/cart/add");
    expect(p.windows.map((w: { state: string }) => w.state)).toEqual([
      "proven",
      "proven",
      "unbacked",
      "open",
    ]);
    click(p.x, p.y);
    await frame();
    expect(props.onSelect).toHaveBeenLastCalledWith("shop/cart/add");
    // Escape clears the choice and tells the page.
    fireEvent.keyDown(scene(), { key: "Escape" });
    expect(scene()).toHaveAttribute("data-chosen", "");
    // Enter chooses what is in the middle.
    fireEvent.keyDown(scene(), { key: "Enter" });
    await frame();
    expect(scene().getAttribute("data-chosen")).not.toBe("");
    // A click on empty ground clears it again.
    click(799, 1);
    await frame();
    expect(scene()).toHaveAttribute("data-chosen", "");
  });

  it("pans with shift or the right button, and pinches to zoom", async () => {
    withGl();
    city();
    size(canvasOf());
    await frame();
    const probe = () => JSON.parse(scene().getAttribute("data-probe")!);
    const before = probe();
    fireEvent.pointerDown(scene(), { pointerId: 1, button: 2, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(scene(), { pointerId: 1, clientX: 180, clientY: 120 });
    fireEvent.pointerUp(scene(), { pointerId: 1, clientX: 180, clientY: 120 });
    await frame();
    expect(probe().x).not.toBe(before.x);
    expect(scene().getAttribute("data-yaw")).toBe(String(Math.round((VIEW.yaw * 180) / Math.PI)));
    fireEvent.pointerDown(scene(), { pointerId: 1, button: 0, clientX: 300, clientY: 200 });
    fireEvent.pointerDown(scene(), { pointerId: 2, button: 0, clientX: 340, clientY: 200 });
    fireEvent.pointerMove(scene(), { pointerId: 2, clientX: 400, clientY: 200 });
    fireEvent.pointerUp(scene(), { pointerId: 2, clientX: 400, clientY: 200 });
    fireEvent.pointerUp(scene(), { pointerId: 1, clientX: 300, clientY: 200 });
    await frame();
    expect(Number(scene().getAttribute("data-zoom"))).toBeGreaterThan(1);
    fireEvent.contextMenu(scene());
  });

  it("names a building's storeys and window states where the pointer rests", async () => {
    withGl();
    city();
    size(canvasOf());
    await frame();
    // Zoomed in, the city: the pointer rests on a building.
    for (let i = 0; i < 4; i += 1) fireEvent.keyDown(scene(), { key: "+" });
    await frame();
    await frame();
    await frame();
    const p = JSON.parse(scene().getAttribute("data-probe")!);
    fireEvent.pointerMove(scene(), { pointerType: "mouse", clientX: p.x, clientY: p.y });
    // Close up, the storey under the pointer: its record and its windows.
    const tip = screen.getByTestId("city-tip");
    expect(tip).toHaveTextContent("shop/cart/add");
    expect(tip).toHaveTextContent("2 with a test1 open1 unbacked");
    fireEvent.pointerLeave(scene());
    expect(screen.queryByTestId("city-tip")).toBeNull();
    fireEvent.keyDown(scene(), { key: "Home" });
    fireEvent.click(screen.getByRole("radio", { name: "Areas" }));
    await frame();
    const q = JSON.parse(scene().getAttribute("data-probe")!);
    fireEvent.pointerMove(scene(), { pointerType: "mouse", clientX: q.x, clientY: q.y });
    expect(screen.getByTestId("city-tip")).toHaveTextContent("Shop3 records");
    // Touch does not hover.
    fireEvent.pointerLeave(scene());
    fireEvent.pointerMove(scene(), { pointerType: "touch", clientX: q.x, clientY: q.y });
    expect(screen.queryByTestId("city-tip")).toBeNull();
  });

  it("names only the building under the pointer and the chosen one when names wait for hover", async () => {
    const names = () => screen.queryAllByTestId(/^city-(cap|area)-/).map((n) => n.textContent);
    withGl();
    const always = city();
    size(canvasOf());
    await frame();
    fireEvent.click(screen.getByRole("radio", { name: "Records" }));
    await frame();
    // The precondition: close up, the city names its buildings by itself.
    expect(screen.queryAllByTestId(/^city-cap-/).length).toBeGreaterThan(0);
    always.unmount();

    withGl();
    city({ names: "hover" });
    size(canvasOf());
    await frame();
    fireEvent.click(screen.getByRole("radio", { name: "Records" }));
    await frame();
    expect(screen.getByTestId("city-map")).toHaveAttribute("data-names", "hover");
    expect(names()).toEqual([]);
    const p = JSON.parse(scene().getAttribute("data-probe")!);
    fireEvent.pointerMove(scene(), { pointerType: "mouse", clientX: p.x, clientY: p.y });
    await frame();
    const shown = screen.queryAllByTestId(/^city-cap-/);
    expect(shown).toHaveLength(1);
    expect(shown[0]).toHaveTextContent("Cart");
    expect(screen.queryAllByTestId(/^city-area-/)).toHaveLength(0);
    fireEvent.pointerLeave(scene());
    await frame();
    expect(names()).toEqual([]);
  });

  it("opens the city in the browser's full screen, and leaves it again", async () => {
    withGl();
    city();
    size(canvasOf());
    await frame();
    const map = screen.getByTestId("city-map");
    let current: Element | null = null;
    const enter = jest.fn(() => {
      current = map;
      document.dispatchEvent(new Event("fullscreenchange"));
      return Promise.resolve();
    });
    const leave = jest.fn(() => {
      current = null;
      document.dispatchEvent(new Event("fullscreenchange"));
      return Promise.resolve();
    });
    Object.defineProperty(document, "fullscreenElement", {
      configurable: true,
      get: () => current,
    });
    Object.defineProperty(document, "exitFullscreen", { configurable: true, value: leave });
    map.requestFullscreen = enter;
    try {
      // The precondition: the map is not full screen yet.
      expect(map).not.toHaveAttribute("data-full");
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Full screen" }));
      });
      expect(enter).toHaveBeenCalledTimes(1);
      expect(map).toHaveAttribute("data-full", "true");
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Leave full screen" }));
      });
      expect(leave).toHaveBeenCalledTimes(1);
      expect(map).not.toHaveAttribute("data-full");
    } finally {
      delete (document as unknown as Record<string, unknown>).fullscreenElement;
      delete (document as unknown as Record<string, unknown>).exitFullscreen;
    }
  });

  it("covers the window where the browser has no full screen, until Escape", async () => {
    withGl();
    city();
    size(canvasOf());
    await frame();
    const map = screen.getByTestId("city-map");
    // The precondition: this browser offers no full screen of its own.
    expect(typeof map.requestFullscreen).not.toBe("function");
    fireEvent.click(screen.getByRole("button", { name: "Full screen" }));
    expect(map).toHaveAttribute("data-full", "true");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(map).not.toHaveAttribute("data-full");
    expect(screen.getByRole("button", { name: "Full screen" })).toBeInTheDocument();
  });

  it("names areas and capabilities beside their plates, whole, as the plan names them", async () => {
    withGl();
    const { props } = city();
    size(canvasOf());
    await frame();
    const angleOf = (el: Element) =>
      Number(/rotate\(([-\d.]+)\)/.exec(el.getAttribute("transform") ?? "")![1]);
    // From home, at the plan's angle, in the plan's own type.
    const shop = screen.getByTestId("city-area-shop");
    expect(shop.tagName.toLowerCase()).toBe("text");
    expect(shop).toHaveClass("t-a-city__label");
    expect(shop).toHaveTextContent("Shop");
    expect(Math.abs(angleOf(shop) - 30)).toBeLessThan(1);
    const cart = screen.getByTestId("city-cap-shop/cart");
    expect(cart).toHaveClass("t-a-city__cap");
    expect(cart).toHaveTextContent("Cart");
    // An area's name is a link to it, as in the plan; a capability's name only names.
    expect(shop).toHaveAttribute("role", "link");
    expect(shop).toHaveAttribute("tabindex", "0");
    expect(cart).not.toHaveAttribute("role");
    expect(cart).not.toHaveAttribute("tabindex");
    fireEvent.click(shop);
    expect(props.onOpenDomain).toHaveBeenCalledWith("shop");
    fireEvent.keyDown(shop, { key: "Enter" });
    expect(props.onOpenDomain).toHaveBeenCalledTimes(2);
    // Turned, the names turn with the city and still read from left to right.
    for (let i = 0; i < 3; i += 1) fireEvent.keyDown(scene(), { key: "ArrowRight" });
    await frame();
    const names = screen.queryAllByTestId(/^city-(cap|area)-/);
    expect(names.length).toBeGreaterThan(0);
    for (const n of names) {
      expect(angleOf(n)).toBeGreaterThan(-90);
      expect(angleOf(n)).toBeLessThan(90);
    }
    // From far only the areas are named.
    fireEvent.click(screen.getByRole("radio", { name: "Areas" }));
    await frame();
    expect(screen.getByTestId("city-area-shop")).toBeInTheDocument();
    expect(screen.queryAllByTestId(/^city-cap-/)).toHaveLength(0);
  });

  it("marks the record the page has chosen, and drops a choice that left the city", async () => {
    withGl();
    const { rerender, props } = city({ selected: "shop/pay/card" });
    size(canvasOf());
    await frame();
    expect(scene()).toHaveAttribute("data-chosen", "");
    fireEvent.keyDown(scene(), { key: "Enter" });
    await frame();
    const chosen = scene().getAttribute("data-chosen");
    expect(chosen).not.toBe("");
    expect(props.onSelect).toHaveBeenCalledWith(null);
    rerender(
      <div data-motion="reduced">
        <City3D {...props} features={[]} domains={[]} selected={null} />
      </div>,
    );
    await frame();
    expect(scene()).toHaveAttribute("data-chosen", "");
    expect(scene()).toHaveAccessibleName("Product city: 0 areas, 0 capabilities, 0 records");
  });

  it("only recolours the city when the theme changes, and behaves the same", async () => {
    const gl = withGl();
    renderEnglish(
      <div data-t-theme="facet" data-t-mode="dark" data-testid="theme" data-motion="reduced">
        <City3D domains={D} features={F} selected={null} />
      </div>,
    );
    size(canvasOf());
    await frame();
    fireEvent.click(screen.getByRole("radio", { name: "Records" }));
    await frame();
    const behaviour = () =>
      ["data-level", "data-zoom", "data-flat", "data-yaw", "data-pitch"].map((a) =>
        scene().getAttribute(a),
      );
    const before = behaviour();
    const names = screen.queryAllByTestId(/^city-(cap|area)-/).map((n) => n.textContent);
    const draws = gl.calls.filter((c) => c === "drawArrays").length;
    const uploads = gl.calls.filter((c) => c === "bufferData").length;
    await act(async () => {
      screen.getByTestId("theme").setAttribute("data-t-mode", "light");
      await Promise.resolve();
    });
    await frame();
    // The theme's colours are read again: the plan's tints are uploaded anew
    // and the city drawn again.
    expect(gl.calls.filter((c) => c === "bufferData").length).toBeGreaterThan(uploads);
    expect(gl.calls.filter((c) => c === "drawArrays").length).toBeGreaterThan(draws);
    // Nothing else changes: the same view, the same names.
    expect(behaviour()).toEqual(before);
    expect(screen.queryAllByTestId(/^city-(cap|area)-/).map((n) => n.textContent)).toEqual(names);
  });

  it("flies when motion is allowed, and the flight can be interrupted", async () => {
    withGl();
    renderEnglish(<City3D domains={D} features={F} selected={null} />);
    size(canvasOf());
    await frame();
    fireEvent.click(screen.getByRole("button", { name: "Turn right" }));
    await frame();
    const mid = Number(scene().getAttribute("data-yaw"));
    // The first frame of a flight has not arrived yet.
    expect(mid).toBeGreaterThan(-85);
    fireEvent.pointerDown(scene(), { pointerId: 1, button: 0, clientX: 10, clientY: 10 });
    fireEvent.pointerUp(scene(), { pointerId: 1, button: 0, clientX: 10, clientY: 10 });
    await frame();
    await frame();
    const stopped = Number(scene().getAttribute("data-yaw"));
    await frame();
    expect(Number(scene().getAttribute("data-yaw"))).toBe(stopped);
  });

  it("gives the context back when it leaves, and falls back when the context is lost", async () => {
    const gl = withGl();
    const { unmount } = city();
    await frame();
    unmount();
    expect(gl.lose).toHaveBeenCalled();
    expect(gl.calls).toContain("deleteProgram");

    withGl();
    city();
    await frame();
    act(() => {
      canvasOf().dispatchEvent(new Event("webglcontextlost", { cancelable: true }));
    });
    expect(screen.queryByTestId("city")).toBeNull();
    expect(webglAvailable()).toBe(false);
  });

  it("still draws in 3D when it is mounted twice, as strict mode does", async () => {
    // A browser's canvas keeps its context: once that context is given back,
    // the same canvas only ever returns it lost.
    const lost = new WeakSet<HTMLCanvasElement>();
    jest.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (
      this: HTMLCanvasElement,
    ) {
      const fake = fakeGl();
      return new Proxy(fake.gl as object, {
        get: (target, key) => {
          if (key === "isContextLost") return () => lost.has(this);
          if (key === "getExtension") return () => ({ loseContext: () => lost.add(this) });
          return Reflect.get(target, key);
        },
      }) as RenderingContext;
    });
    renderEnglish(
      <StrictMode>
        <City3D domains={D} features={F} selected={null} />
      </StrictMode>,
    );
    await frame();
    expect(scene().querySelectorAll("canvas")).toHaveLength(1);
    expect(lost.has(canvasOf())).toBe(false);
  });

  it("draws nothing and says so when the program does not link", () => {
    const fake = fakeGl();
    const broken = new Proxy(fake.gl as object, {
      get: (target, key) =>
        key === "getProgramParameter" ? () => false : Reflect.get(target, key),
    });
    jest
      .spyOn(HTMLCanvasElement.prototype, "getContext")
      .mockImplementation(() => broken as RenderingContext);
    city();
    expect(screen.queryByTestId("city")).toBeNull();
    expect(webglAvailable()).toBe(false);
  });
});

it("encodes fix and deviation colours on storeys, and every window of a storey wears its colour", () => {
  const source = FEATURES.find(
    (feature) =>
      feature.scenarios > 0 &&
      DOMAINS.some(
        (domain) =>
          domain.id === feature.domain &&
          domain.capabilities.some((capability) => capability.id === feature.capability),
      ),
  )!;
  const counts = [0, 2, 3, 7, 8, 19, 20, null];
  const features = counts.map((fixCount, i) => ({
    ...source,
    id: source.id + "-" + i,
    fixCount,
    deviationCount: i % 2,
  }));
  const fixes = buildWorld(DOMAINS, features, "fixes");
  expect(fixes.floors.map((floor) => floor.lensColour)).toEqual([0, 1, 2, 2, 3, 3, 4, 7]);
  // A storey keeps one window per scenario; a proven count of −1 tells the
  // shader that all of them wear the storey's lens colour, its tint.
  expect(fixes.floors.every((floor) => floor.windows.length === source.scenarios)).toBe(true);
  const p = paletteOf(() => "");
  const mesh = meshOf(fixes, (f) => planTint(p, f));
  const encoded = new Map<number, number[]>();
  for (let offset = 0; offset < mesh.length; offset += CITY_STRIDE) {
    const floor = mesh[offset + 9];
    if (floor >= 0) encoded.set(floor, [...mesh.slice(offset + 13, offset + 19)]);
  }
  expect([...encoded.entries()]).toEqual(
    fixes.floors.map((f) => [
      f.index,
      [source.scenarios, -1, 0, ...p.storeys[f.lensColour!].map((x) => Math.fround(x))],
    ]),
  );

  // A planned and a deprecated record show their count colour, not the hatching.
  const lifecycles = buildWorld(
    DOMAINS,
    [
      { ...features[4], lifecycle: "planned" },
      { ...features[6], lifecycle: "deprecated" },
    ],
    "fixes",
  );
  expect(lifecycles.floors.map((floor) => [floor.kind, floor.lensColour])).toEqual([
    ["planned", 3],
    ["deprecated", 4],
  ]);
  const lifecycleMesh = meshOf(lifecycles);
  const lifecycleBands = new Set<number>();
  for (let offset = 0; offset < lifecycleMesh.length; offset += CITY_STRIDE)
    if (lifecycleMesh[offset + 9] >= 0) lifecycleBands.add(lifecycleMesh[offset + 14]);
  expect([...lifecycleBands]).toEqual([-1]);

  const deviations = buildWorld(DOMAINS, features, "deviations");
  expect(deviations.floors.map((floor) => floor.lensColour)).toEqual([5, 6, 5, 6, 5, 6, 5, 6]);
  expect(deviations.floors.every((floor) => floor.windows.length === source.scenarios)).toBe(true);
  const tests = buildWorld(DOMAINS, features);
  expect(tests.floors.map((floor) => floor.lensColour)).toEqual(counts.map(() => null));
  expect(tests.floors[0].windows).toEqual(windowsOf(features[0]));
  expect(tests.floors[0].windows.length).toBeGreaterThan(0);
});

it("shows the active storey legend in WebGL and describes measured floors", async () => {
  const { calls } = withGl();
  const feature = { ...F[0], fixCount: 3, deviationCount: 0 };
  const props = { domains: D, features: [feature], selected: null };
  const { rerender } = render(<City3D {...props} lens="fixes" />);
  expect(screen.getByTestId("storey-legend")).toHaveTextContent("3–7");
  expect(screen.getByTestId("city-list")).toHaveTextContent(feature.id + ": 3 fixes");
  await frame();
  expect(calls).toContain("drawArrays");

  rerender(<City3D {...props} lens="deviations" />);
  expect(screen.getByTestId("storey-legend")).toHaveTextContent("With deviations");
  expect(screen.getByTestId("city-list")).toHaveTextContent(feature.id + ": 0 deviations");

  rerender(<City3D {...props} />);
  expect(screen.getByTestId("city-legend")).toBeInTheDocument();
  expect(screen.queryByTestId("storey-legend")).not.toBeInTheDocument();
});

it("reads all eight theme storey colours in palette order, for the storeys' tints", () => {
  const rgb = Array.from({ length: 8 }, (_, i) => [i * 30 + 1, i * 30 + 2, i * 30 + 3]);
  const css = new Map<string, string>(
    STOREY_COLOURS.map((name, i) => [name, `rgb(${rgb[i].join(", ")})`]),
  );
  const p = paletteOf((name) => css.get(name) ?? "");
  expect(p.storeys.flat()).toEqual(rgb.flat().map((value) => value / 255));
  // A storey in a count lens wears its colour, in the city as in the plan.
  const features = F.map((feature, i) => ({ ...feature, fixCount: [2, 9, null, null][i] }));
  const world = buildWorld(D, features, "fixes");
  const f = world.floors.find((x) => x.lensColour != null)!;
  expect(planTint(p, f)).toEqual(p.storeys[f.lensColour!]);
});

it("draws the storeys in the Bug fixes colours, and picks districts from far", async () => {
  const { drawArrays, uniformMatrix4fv } = withGl();
  const features = F.map((feature, i) => ({ ...feature, fixCount: [2, 9, null, null][i] }));
  const world = buildWorld(D, features, "fixes");
  // In a count lens a record's tower takes its storey's colour.
  const p = paletteOf(() => "");
  const mesh = meshOf(world, (f) => planTint(p, f));
  const tints = new Map<number, number[]>();
  for (let i = 0; i < mesh.length; i += CITY_STRIDE)
    if (mesh[i + 9] >= 0) tints.set(mesh[i + 9], [...mesh.slice(i + 16, i + 19)]);
  for (const f of world.floors)
    expect(tints.get(f.index)).toEqual(
      f.lensColour == null ? [0, 0, 0] : p.storeys[f.lensColour].map((x) => Math.fround(x)),
    );

  city({ lens: "fixes", features });
  size(canvasOf());
  await frame();
  const onScreen = (point: [number, number, number]) => {
    const matrix = uniformMatrix4fv.mock.lastCall![2];
    const [x, y] = project(matrix, point, 800, 400)!;
    return { clientX: Math.round(x), clientY: Math.round(y) };
  };
  // Zoomed in, the city: a building's tip names its records' fixes.
  for (let i = 0; i < 4; i += 1) fireEvent.keyDown(scene(), { key: "+" });
  await frame();
  const cart = world.buildings[0];
  fireEvent.pointerMove(scene(), {
    pointerType: "mouse",
    ...onScreen([cart.cx, cart.top - 0.01, cart.cz]),
  });
  expect(screen.getByTestId("city-tip")).toHaveTextContent("shop/cart/remove: 9 fixes");

  drawArrays.mockClear();
  fireEvent.click(screen.getByRole("radio", { name: "Areas" }));
  await frame();
  expect(scene()).toHaveAttribute("data-level", "far");
  // From far the city is the plan, in one draw of the whole mesh.
  expect(scene()).toHaveAttribute("data-flat", "1");
  expect(drawArrays.mock.calls[0]).toEqual([0, 0, mesh.length / CITY_STRIDE]);
  expect(screen.getByTestId("city-area-shop")).toBeInTheDocument();
  expect(screen.queryByTestId("city-cap-shop/cart")).not.toBeInTheDocument();
  const shop = world.districts[0];
  const point = onScreen([(shop.x0 + shop.x1) / 2, shop.height, (shop.z0 + shop.z1) / 2]);
  fireEvent.pointerMove(scene(), { pointerType: "mouse", ...point });
  expect(screen.getByTestId("city-tip")).toHaveTextContent("Shop3 records");
  fireEvent.pointerDown(scene(), { pointerId: 1, button: 0, ...point });
  fireEvent.pointerUp(scene(), { pointerId: 1, button: 0, ...point });
  expect(scene()).toHaveAttribute("data-chosen", "shop");

  fireEvent.keyDown(scene(), { key: "Home" });
  await frame();
  expect(scene()).toHaveAttribute("data-chosen", "");
  fireEvent.click(screen.getByRole("radio", { name: "Areas" }));
  await frame();
  expect(scene()).toHaveAttribute("data-level", "far");
  fireEvent.keyDown(scene(), { key: "Enter" });
  expect(scene()).toHaveAttribute("data-chosen", "shop");
});

describe("wiring", () => {
  const wired = F.map((f) =>
    f.id === "shop/cart/add"
      ? { ...f, dependsOn: ["shop/pay/card"] }
      : f.id === "ops/log/ship"
        ? { ...f, dependsOn: ["shop/cart/remove"] }
        : f,
  );

  /** How the last frame drew the street over the wiring: whether it blended,
   * what depth mask it drew with, and whether both were restored after. */
  const lastIndex = (
    log: [string, unknown[]][],
    hit: (entry: [string, unknown[]], i: number) => boolean,
  ) => {
    for (let i = log.length - 1; i >= 0; i -= 1) if (hit(log[i], i)) return i;
    return -1;
  };
  const streetPassOf = (log: [string, unknown[]][]) => {
    const at = lastIndex(
      log,
      ([key, args]) => key === "uniform1f" && args[0] === "uPass" && args[1] === 2,
    );
    if (at < 0) return null;
    const wires = lastIndex(
      log,
      ([key, args], i) => i < at && key === "uniform1f" && args[0] === "uPass" && args[1] === 0,
    );
    const before = log.slice(wires, at);
    const after = log.slice(at);
    return {
      blend: before.some(([key]) => key === "enable"),
      depthMask: before.filter(([key]) => key === "depthMask").at(-1)?.[1][0],
      restored:
        after.some(([key, args]) => key === "depthMask" && args[0] === true) &&
        after.some(([key]) => key === "disable"),
    };
  };

  it("shows the wiring from below, lights a building's cables, and comes back over the street", async () => {
    const { log } = withGl();
    renderEnglish(
      <div data-motion="reduced">
        <City3D domains={D} features={wired} selected={null} />
      </div>,
    );
    size(canvasOf());
    await frame();
    expect(scene()).toHaveAttribute("data-cables", "2");
    expect(Number(scene().getAttribute("data-pitch"))).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "Wiring" }));
    await frame();
    expect(scene()).toHaveAttribute("data-wiring", "on");
    expect(Number(scene().getAttribute("data-pitch"))).toBeLessThan(0);
    // From below the street is drawn last, blended, without writing depth,
    // and the state is put back after it.
    expect(streetPassOf(log)).toEqual({ blend: true, depthMask: false, restored: true });
    expect(screen.getByTestId("city-legend-cable")).toHaveTextContent(
      "Cable = dependency · 2 cables",
    );
    expect(screen.queryByTestId("city-no-cables")).toBeNull();
    // The list read aloud names what each building is wired to.
    expect(within(screen.getByTestId("city-list")).getByText(/^Cart:/)).toHaveTextContent(
      "wired to Payment, Logging",
    );
    // Pointing at Cart from below lights both of its cables.
    const p = JSON.parse(scene().getAttribute("data-probe")!);
    fireEvent.pointerMove(scene(), { pointerType: "mouse", clientX: p.x, clientY: p.y });
    await frame();
    expect(screen.getByTestId("city-tip-cables")).toHaveTextContent("2 cables");
    expect(scene()).toHaveAttribute("data-wired", "shop/cart>shop/pay shop/cart>ops/log");
    fireEvent.pointerLeave(scene());
    await frame();
    expect(scene()).toHaveAttribute("data-wired", "");
    // A drag may tilt the view back over the street while the wiring stays on.
    fireEvent.keyDown(scene(), { key: "ArrowDown" });
    for (let i = 0; i < 30; i += 1) fireEvent.keyDown(scene(), { key: "ArrowDown" });
    await frame();
    expect(Number(scene().getAttribute("data-pitch"))).toBeGreaterThan(0);
    // From above the street is solid and writes its depth, so no plate paints over the blocks.
    expect(streetPassOf(log)).toEqual({ blend: false, depthMask: true, restored: true });
    fireEvent.keyDown(scene(), { key: "0" });
    await frame();
    expect(Number(scene().getAttribute("data-pitch"))).toBeLessThan(0);
    // Off again, the view comes back over the street.
    fireEvent.click(screen.getByRole("button", { name: "Wiring" }));
    await frame();
    expect(scene()).toHaveAttribute("data-wiring", "off");
    expect(Number(scene().getAttribute("data-pitch"))).toBeGreaterThan(0);
    expect(screen.queryByTestId("city-legend-cable")).toBeNull();
  });

  it("brings a view left below the street back over it when the last cable goes", async () => {
    withGl();
    const { rerender } = renderEnglish(
      <div data-motion="reduced">
        <City3D domains={D} features={wired} selected={null} />
      </div>,
    );
    size(canvasOf());
    await frame();
    fireEvent.click(screen.getByRole("button", { name: "Wiring" }));
    await frame();
    expect(Number(scene().getAttribute("data-pitch"))).toBeLessThan(0);
    // The time slider takes the dependencies away: the wiring stays switched on.
    rerender(
      <div data-motion="reduced">
        <City3D domains={D} features={F} selected={null} />
      </div>,
    );
    await frame();
    expect(scene()).toHaveAttribute("data-wiring", "on");
    expect(scene()).toHaveAttribute("data-cables", "0");
    expect(Number(scene().getAttribute("data-pitch"))).toBe(
      Math.round((VIEW.pitch * 180) / Math.PI),
    );
    expect(screen.getByTestId("city-no-cables")).toBeInTheDocument();
  });

  it("says so instead of tilting into an empty underground when no record depends on another capability", async () => {
    withGl();
    city();
    size(canvasOf());
    await frame();
    const pitch = scene().getAttribute("data-pitch");
    fireEvent.click(screen.getByRole("button", { name: "Wiring" }));
    await frame();
    expect(scene()).toHaveAttribute("data-wiring", "on");
    expect(scene()).toHaveAttribute("data-pitch", pitch);
    expect(screen.getByTestId("city-no-cables")).toHaveTextContent(
      "No record depends on a record of another capability",
    );
    expect(screen.getByTestId("city-legend-cable")).toHaveTextContent("0 cables");
  });
});

/** "Areas": each building in one colour, the median of its storeys. -------------------------- */

describe("a building seen as a whole", () => {
  const one = (extra: Partial<FeatureView>[], lens: "tests" | "fixes" | "deviations" = "tests") => {
    const world = buildWorld(
      D,
      extra.map((x, i) => feature(`shop/cart/r${i}`, x)),
      lens,
    );
    return { world, b: world.buildings[0] };
  };
  const p = { ...paletteOf(() => ""), ok: [0, 1, 0], warn: [1, 0, 0] } as Palette;
  const near = (a: number[], e: number[]) => a.forEach((v, i) => expect(v).toBeCloseTo(e[i], 5));

  it("takes the middle value of an odd count and the mean of the two middle ones of an even count", () => {
    expect(medianOf([])).toBeNull();
    expect(medianOf([7])).toBe(7);
    expect(medianOf([9, 1, 4])).toBe(4);
    expect(medianOf([1, 0.25, 0, 1, 0.5])).toBe(0.5);
    expect(medianOf([1, 0, 0.5, 1])).toBe(0.75);
    expect(medianOf([3, 1])).toBe(2);
  });

  it("colours an all-tested building fully in the good colour", () => {
    const { world, b } = one([
      { scenarios: 3, proven: 3 },
      { scenarios: 1, proven: 1 },
      { scenarios: 5, proven: 5 },
    ]);
    expect(buildingMedian(world, b)).toEqual({ value: 1, planned: false });
    near(medianTint(p, world, b), [0, 1, 0]);
  });

  it("colours a mixed building by the median of its storeys' tested shares", () => {
    // Odd: shares 0, 0.25 and 1; the median is the middle one.
    let { world, b } = one([
      { scenarios: 4, proven: 4 },
      { scenarios: 2, proven: 0 },
      { scenarios: 4, proven: 1 },
    ]);
    expect(world.floors.map((f) => storeyValue(f, "tests"))).toEqual([1, 0, 0.25]);
    expect(buildingMedian(world, b).value).toBe(0.25);
    near(medianTint(p, world, b), cityMix(p.warn, p.ok, 0.25));
    // Even: shares 0, 0.5, 1 and 1; the mean of the two middle ones.
    ({ world, b } = one([
      { scenarios: 2, proven: 1 },
      { scenarios: 5, proven: 0 },
      { scenarios: 3, proven: 3 },
      { scenarios: 2, proven: 2 },
    ]));
    expect(buildingMedian(world, b).value).toBe(0.75);
    near(medianTint(p, world, b), cityMix(p.warn, p.ok, 0.75));
    // Not the share of all its scenarios together (6 of 12): one storey, one voice.
    expect(shareOf(b)).toBe(0.5);
  });

  it("calls a building not measured only when most of its storeys are", () => {
    // A planned record and one without scenarios have no tested share.
    let { world, b } = one([
      { scenarios: 2, proven: 0, lifecycle: "planned" },
      { scenarios: 2, proven: 0, lifecycle: "planned" },
      { scenarios: 4, proven: 4 },
    ]);
    expect(buildingMedian(world, b)).toEqual({ value: null, planned: true });
    expect(medianTint(p, world, b)).toEqual(p.planWash);
    ({ world, b } = one([{ scenarios: 0 }, { scenarios: 0 }, { scenarios: 2, proven: 1 }]));
    expect(buildingMedian(world, b)).toEqual({ value: null, planned: false });
    expect(medianTint(p, world, b)).toEqual(p.faint);
    // Exactly half without a value: the others decide.
    ({ world, b } = one([
      { scenarios: 2, proven: 0, lifecycle: "planned" },
      { scenarios: 4, proven: 3 },
    ]));
    expect(buildingMedian(world, b).value).toBe(0.75);
  });

  it("takes the median count in the bug-fix and deviation lenses", () => {
    const fixes = (counts: (number | null)[]) => {
      const { world, b } = one(
        counts.map((fixCount) => ({ scenarios: 1, fixCount })),
        "fixes",
      );
      return { m: buildingMedian(world, b), tint: medianTint(p, world, b) };
    };
    // 0, 2 and 9 fixes: the median storey has 2, the band 1–2.
    let r = fixes([9, 0, 2]);
    expect(r.m.value).toBe(2);
    expect(r.tint).toEqual(p.storeys[1]);
    // 1 and 8: the median 4.5 rounds half up to 5, in the band 3–7.
    r = fixes([1, 8]);
    expect(r.m.value).toBe(5);
    expect(r.tint).toEqual(p.storeys[2]);
    // An even tie between none and one: the median rounds up to one fix,
    // as it does for deviations below.
    r = fixes([0, 1]);
    expect(r.m.value).toBe(1);
    expect(r.tint).toEqual(p.storeys[1]);
    // Most storeys not measured: the building is not measured.
    r = fixes([null, null, 5]);
    expect(r.m.value).toBeNull();
    expect(r.tint).toEqual(p.storeys[UNMEASURED_COLOUR]);
    // Half not measured: the measured half decides.
    r = fixes([null, 20]);
    expect(r.m.value).toBe(20);
    expect(r.tint).toEqual(p.storeys[4]);

    const deviations = (counts: number[]) => {
      const { world, b } = one(
        counts.map((deviationCount) => ({ scenarios: 1, deviationCount })),
        "deviations",
      );
      return medianTint(p, world, b);
    };
    expect(deviations([0, 0, 3])).toEqual(p.storeys[5]);
    expect(deviations([0, 3, 3])).toEqual(p.storeys[6]);
    // An even tie between none and some: the median rounds up to some.
    expect(deviations([0, 2])).toEqual(p.storeys[6]);
    expect(deviations([0, 1])).toEqual(p.storeys[6]);
  });

  it("gives every face of a building the same one colour, and nothing else one", () => {
    const world = buildWorld(D, F);
    const mesh = meshOf(
      world,
      () => [0.5, 0.5, 0.5],
      (b) => [b.index / 10, 0.25, 0.75],
    );
    const wholes = new Map<number, string>();
    for (let i = 0; i < mesh.length; i += CITY_STRIDE) {
      const whole = [...mesh.slice(i + 22, i + 25)].map((x) => x.toFixed(4)).join(" ");
      const floor = mesh[i + 9];
      const building = mesh[i + 8];
      const expected = floor < 0 ? [0, 0, 0] : [building / 10, 0.25, 0.75];
      expect(whole).toBe(expected.map((x) => x.toFixed(4)).join(" "));
      if (floor >= 0) wholes.set(building, whole);
    }
    expect(wholes.size).toBe(world.buildings.filter((b) => b.floors.length).length);
  });

  it("blends the storeys' detail out across the threshold of Areas, without a step", () => {
    const farAt = 200;
    expect(detailOf(farAt * (1 - DETAIL_BAND), farAt)).toBe(1);
    expect(detailOf(farAt, farAt)).toBeCloseTo(0.5);
    expect(detailOf(farAt * (1 + DETAIL_BAND), farAt)).toBe(0);
    // "Areas" goes to 1.2 × farAt, "Capabilities" to the home view and "Records" nearer.
    expect(detailOf(farAt * 1.2, farAt)).toBe(0);
    expect(levelOf(farAt * 1.2, farAt)).toBe("far");
    expect(detailOf(farAt / VIEW.farBeyond, farAt)).toBe(1);
    expect(detailOf(recordsDistance(farAt / VIEW.farBeyond, farAt), farAt)).toBe(1);
    // Continuous: no two neighbouring distances differ by more than a sliver.
    let last = 1;
    for (let d = farAt * 0.8; d <= farAt * 1.3; d += farAt / 1000) {
      const now = detailOf(d, farAt);
      expect(now).toBeLessThanOrEqual(last + 1e-12);
      expect(last - now).toBeLessThan(0.02);
      last = now;
    }
  });

  it("hides seams, windows and storey colours at Areas and shows them at Records", async () => {
    const { log } = withGl();
    city();
    size(canvasOf());
    await frame();
    const detail = () =>
      log.filter(([key, args]) => key === "uniform1f" && args[0] === "uDetail").at(-1)![1][1];
    // The fragment shader draws the seams, the windows and the storey colour
    // only as far as uDetail asks.
    const source = log
      .filter(([key]) => key === "shaderSource")
      .map(([, args]) => String(args[1]))
      .join("\n");
    expect(source).toContain("return mix(vWhole, bare ? vTint : uFacade, uDetail);");
    expect(source).toContain("mix(0.9, 1.0, step(0.04, vUv.y)), uDetail)");
    expect(source).toContain("mix(colour, glass, inside * uDetail)");
    fireEvent.click(screen.getByRole("radio", { name: "Areas" }));
    await frame();
    expect(scene()).toHaveAttribute("data-level", "far");
    expect(scene()).toHaveAttribute("data-detail", "0");
    expect(detail()).toBe(0);
    fireEvent.click(screen.getByRole("radio", { name: "Capabilities" }));
    await frame();
    expect(scene()).toHaveAttribute("data-detail", "1");
    fireEvent.click(screen.getByRole("radio", { name: "Records" }));
    await frame();
    expect(scene()).toHaveAttribute("data-level", "near");
    expect(scene()).toHaveAttribute("data-detail", "1");
    expect(detail()).toBe(1);
  });
});

/** The wheel zooms towards the pointer. ----------------------------------------------------- */

describe("zooming at the pointer", () => {
  const world = buildWorld(D, F);
  const tallest = world.buildings.reduce((a, b) => (b.top > a.top ? b : a));
  const roofSeen = (c: Camera, aspect: number) => {
    // The view point over the middle of the tallest building's roof.
    const m = viewProjection(c, aspect);
    const [x, y] = project(m, [tallest.cx, tallest.top, tallest.cz], 2 * aspect, 2)!;
    return { nx: x / aspect - 1, ny: 1 - y };
  };

  it("holds the building under the pointer, zooming in and out", () => {
    const c = { ...homeCamera(60), tx: 3, tz: -2, home: undefined };
    const { nx, ny } = roofSeen(c, 2);
    expect(Math.hypot(nx, ny)).toBeGreaterThan(0.05);
    const hit = anchorAt(world, rayAt(c, nx, ny, 2))!;
    // The pointer is on the roof, not on the ground behind it.
    expect(hit[1]).toBeCloseTo(tallest.top, 6);
    for (const factor of [1.6, 1 / 1.6]) {
      const z = zoomAt(c, factor, nx, ny, 2, world);
      const after = anchorAt(world, rayAt(z, nx, ny, 2))!;
      for (let i = 0; i < 3; i += 1) expect(after[i]).toBeCloseTo(hit[i], 6);
    }
    // Back and forth returns to the same view.
    const there = zoomAt(c, 1.6, nx, ny, 2, world);
    const back = zoomAt(there, 1 / 1.6, nx, ny, 2, world);
    expect(back.tx).toBeCloseTo(c.tx, 6);
    expect(back.tz).toBeCloseTo(c.tz, 6);
    expect(back.dist).toBeCloseTo(c.dist, 6);
  });

  it("holds the ground between buildings, through the plan's lens as it gives way", () => {
    const atlas = buildWorld(DOMAINS.slice(0, 2), FEATURES);
    const c = homeCamera(60);
    const ray = rayAt(c, -0.5, -0.6, 2);
    expect(anchorAt(atlas, ray)).toEqual(groundAt(ray));
    const before = groundAt(ray)!;
    const z = zoomAt(c, 1.5, -0.5, -0.6, 2, atlas);
    expect(flatOf(z)).toBeLessThan(flatOf(c));
    const after = groundAt(rayAt(z, -0.5, -0.6, 2))!;
    expect(after[0]).toBeCloseTo(before[0], 6);
    expect(after[2]).toBeCloseTo(before[2], 6);
  });

  it("zooms about the point at the target's depth above the horizon, and keeps the target near the city", () => {
    const c = { ...homeCamera(120), pitch: 0.15, home: undefined };
    expect(anchorAt(world, rayAt(c, 0, 0.99, 2))).toBeNull();
    const anchor = zoomFocus(c, 0, 0.99, 2, world).anchor;
    // The point at the target's depth, held no higher than the city's top.
    expect(anchor[1]).toBeCloseTo(world.height, 6);
    const up = zoomAt(c, 2, 0, 0.99, 2, world);
    expect(up.dist).toBe(c.dist / 2);
    // Towards it: the target stays within the city's height.
    expect(up.ty).toBeGreaterThanOrEqual(0);
    expect(up.ty).toBeLessThanOrEqual(world.height);
    // Zoomed out far at the edge of the view, the target stays near the city.
    let far = homeCamera(60);
    for (let i = 0; i < 20; i += 1) far = zoomAt(far, 0.7, 0.95, -0.95, 2, world);
    expect(Math.abs(far.tx)).toBeLessThanOrEqual(world.width / 2 + 20);
    expect(Math.abs(far.tz)).toBeLessThanOrEqual(world.depth / 2 + 20);
    // Nor does it rise above the city's top, wherever the pointer is.
    expect(far.ty).toBeGreaterThanOrEqual(0);
    expect(far.ty).toBeLessThanOrEqual(world.height);
    let up2: Camera = { ...homeCamera(120), pitch: VIEW.minPitch, home: undefined };
    for (let i = 0; i < 10; i += 1) up2 = zoomAt(up2, 1.15, 0, 0.99, 2, world);
    expect(up2.ty).toBeLessThanOrEqual(world.height);
    // Even about an anchor held from a taller city, as a gesture's anchor is
    // held while the time slider takes a tower away.
    const held = zoomAt({ ...homeCamera(60), pitch: 0, home: undefined }, 1.5, 0, 0, 2, world, [
      0,
      world.height * 20,
      0,
    ]);
    expect(held.ty).toBeLessThanOrEqual(world.height + 1e-9);
  });

  it.each(["buildings", "towers"] as const)(
    "keeps the city in view when zooming at the lowest tilt with the pointer above the horizon, at any turn, in %s mode",
    (mode) => {
      // The small city of these tests and one as large as a real registry.
      for (const w of [
        buildWorld(D, F, "tests", mode),
        buildWorld(DOMAINS, FEATURES, "tests", mode),
      ]) {
        const boxes = w.floors.map((f) => floorBox(w, f.index));
        // In view: some corner of some building projects into the view, the
        // view looks at a building somewhere across it, or it is centred on
        // the city's own ground.
        const inView = (c: Camera) => {
          const m = viewProjection(c, 2);
          const corner = w.buildings.some((b) =>
            [b.x0, b.x1].some((x) =>
              [0, b.top].some((y) =>
                [b.z0, b.z1].some((z) => {
                  const q = project(m, [x, y, z], 4, 2);
                  return !!q && q[0] >= 0 && q[0] <= 4 && q[1] >= 0 && q[1] <= 2;
                }),
              ),
            ),
          );
          const steps = [-0.9, -0.45, 0, 0.45, 0.9];
          // The city's ground reaches 20 units past its footprint, as far
          // as a zoom may hold the ground under the pointer; above it, the
          // target stays no higher than what stands near (`overSky`).
          const onGround = Math.abs(c.tx) <= w.width / 2 + 20 && Math.abs(c.tz) <= w.depth / 2 + 20;
          return (
            corner ||
            onGround ||
            steps.some((x) =>
              steps.some((y) =>
                boxes.some(([lo, hi]) => hitBox(rayAt(c, x, y, 2), lo, hi) != null),
              ),
            )
          );
        };
        // Never rising above everything that stands within the camera's
        // distance of the target: higher, the view looks over it into the sky.
        const overSky = (c: Camera, prev: Camera) =>
          c.ty > prev.ty + 1e-9 &&
          !boxes.some(
            ([lo, hi]) =>
              hi[1] >= c.ty - 1e-9 &&
              Math.hypot(
                Math.max(lo[0] - c.tx, 0, c.tx - hi[0]),
                Math.max(lo[2] - c.tz, 0, c.tz - hi[2]),
              ) <= Math.max(c.dist, prev.dist),
          );
        const lost: string[] = [];
        for (const yaw of [VIEW.yaw, 0, 0.3, 2.4, 3.5, 5])
          for (const nx of [-0.9, -0.5, 0, 0.5, 0.9])
            for (const ny of [0.1, 0.5, 0.85, 0.95]) {
              let c: Camera = { ...homeCamera(120), yaw, pitch: VIEW.minPitch, home: undefined };
              // One wheel notch at a time, each a fresh gesture, in and back out.
              for (const factor of [Math.exp(120 * 0.0012), Math.exp(-120 * 0.0012)])
                for (let i = 0; i < 40; i += 1) {
                  const prev = c;
                  c = zoomAt(c, factor, nx, ny, 2, w);
                  if (c.ty < 0 || overSky(c, prev) || !inView(c))
                    lost.push(
                      `${yaw} ${nx},${ny} step ${i} at ${[c.tx, c.ty, c.tz].map((v) => v.toFixed(1))}`,
                    );
                }
            }
        expect(lost.slice(0, 5)).toEqual([]);
      }
    },
  );

  // How far a wheel notch may move the target, in shares of the distance the
  // notch changes: the target nears the anchor by that share, and the anchor
  // lies within the distance plus four times the eye's from the target.
  const ZOOM_BOUND = 5;
  /** Whether the eye of `c` stands inside a storey or a tower of `w`, or
   * nearer to one than the view starts drawing. */
  const eyeInside = (w: World, c: Camera) => {
    const eye = eyeOf(c);
    return w.floors.some((f) => {
      const [lo, hi] = floorBox(w, f.index);
      return [0, 1, 2].every((k) => eye[k] > lo[k] - VIEW.near && eye[k] < hi[k] + VIEW.near);
    });
  };

  it("flies to a record's storey from outside every building, and zooms on from there", () => {
    const w = buildWorld(DOMAINS, FEATURES, "tests", "buildings");
    const home = homeView(w, 2).dist;
    // Turned once to the right, as the reviewer found it.
    const from: Camera = { ...homeCamera(home), yaw: 0, home: undefined };
    const board = w.floors.filter((f) => f.feature.id.startsWith("workspace/board/"));
    expect(board.length).toBeGreaterThan(0);
    for (const f of board) {
      const c: Camera = {
        ...from,
        ...viewOfPlace(w, { kind: "floor", index: f.index }, home, from),
      };
      expect(eyeInside(w, c)).toBe(false);
      expect(zoomTo(c, c.dist * 1.15, w)).not.toBe(c);
      expect(zoomTo(c, c.dist / 1.15, w).dist).toBeLessThanOrEqual(c.dist);
    }
  });

  it("sees a place from a little steeper where no nearer view along the line is clear", () => {
    const w0 = buildWorld(DOMAINS, FEATURES, "tests", "buildings");
    // The tallest building, made as wide as the whole city, so every nearer
    // eye along the line stands inside it.
    const big = w0.buildings.reduce((a, b) => (b.top > a.top ? b : a));
    const w: World = {
      ...w0,
      buildings: w0.buildings.map((b) =>
        b === big ? { ...b, x0: -500, x1: 500, z0: -500, z1: 500 } : b,
      ),
    };
    const from: Camera = {
      ...homeCamera(60),
      tx: big.cx,
      // The eye halfway up the building, far enough out that a steep view
      // clears its roof.
      ty: big.top / 2 - (big.top + 10) * Math.sin(VIEW.minPitch),
      tz: big.cz,
      pitch: VIEW.minPitch,
      dist: big.top + 10,
      home: undefined,
    };
    expect(eyeInside(w, from)).toBe(true);
    const c = clearOfBuildings(w, from);
    expect(eyeInside(w, c)).toBe(false);
    // Only as steep as it takes.
    expect(c.pitch).toBeGreaterThan(from.pitch);
    expect(c.pitch).toBeLessThan(VIEW.maxPitch);
    expect(eyeInside(w, { ...c, pitch: c.pitch - 0.02 })).toBe(true);
    expect([c.tx, c.ty, c.tz, c.yaw]).toEqual([from.tx, from.ty, from.tz, from.yaw]);
  });

  it.each(["buildings", "towers"] as const)(
    "ends every fly to a record or a scenario outside every building, at any turn, in %s mode",
    (mode) => {
      const w = buildWorld(DOMAINS, FEATURES, "tests", mode);
      const home = homeView(w, 2).dist;
      const inside: string[] = [];
      for (const yaw of [0, 0.4, VIEW.yaw, 1.6, 2.5, 3.6, 5])
        for (const f of w.floors)
          for (const p of [
            { kind: "floor" as const, index: f.index },
            ...(mode === "towers" ? [{ kind: "floor" as const, index: f.index, storey: 0 }] : []),
          ]) {
            const from: Camera = { ...homeCamera(home), yaw, home: undefined };
            const c: Camera = { ...from, ...viewOfPlace(w, p, home, from) };
            if (eyeInside(w, c)) inside.push(`${f.feature.id} ${p.storey ?? ""} at ${yaw}`);
          }
      expect(inside.slice(0, 5)).toEqual([]);
    },
  );

  it("ends a wheel gesture the camera passed, or whose step only dollied, and caps the target's climb", () => {
    const w = buildWorld(DOMAINS, FEATURES, "tests", "buildings");
    const { dist: home, at } = homeView(w, 2);
    const c: Camera = { ...homeCamera(home, false, at), dist: 40, ty: 0 };
    const step = { x: 400, y: 100, nx: 0, ny: 0.5, aspect: 2, now: 40 };
    const fresh = zoomFocus(c, 0, 0.5, 2, w).anchor;
    // An anchor behind the eye is not held: the step takes what is under
    // the pointer now.
    const eye = eyeOf(c);
    const behind: Vec3 = [2 * eye[0] - c.tx, eye[1], 2 * eye[2] - c.tz];
    const passed = { anchor: behind, nx: 0, x: 400, y: 100, at: 0 };
    expect(wheelZoom(c, 1.155, step, w, passed).gesture.anchor).toEqual(fresh);
    // A held anchor high above: the target climbs a quarter of the
    // distance at most.
    const high: Vec3 = [c.tx + 30, w.height, c.tz + 30];
    const z = zoomAt(c, 1.155, 0, 0.5, 2, w, high);
    expect(z.ty).toBeGreaterThan(0);
    expect(z.ty - c.ty).toBeLessThanOrEqual(0.25 * z.dist + 1e-9);
    // A step that only dollies, as where the eye would enter a building or
    // passed one behind it, ends the gesture: the next step refocuses.
    let found = 0;
    for (const b of w.buildings)
      for (const [yaw, pitch, m, f] of [0, 1.2, 2.5, 4].flatMap((y) =>
        [VIEW.minPitch, 0.3, 0.6].flatMap((p) =>
          [1, 1.5, 2.5, 4].flatMap((k) => [1.155, 1 / 1.155].map((f) => [y, p, k, f])),
        ),
      )) {
        const near: Camera = {
          ...c,
          tx: b.cx,
          tz: b.cz,
          yaw,
          pitch,
          dist: nearestDist(w) * m,
          home: undefined,
        };
        if (eyeInside(w, near)) continue;
        const out = wheelZoom(near, f, step, w, null);
        const o = out.camera;
        if (o.dist === near.dist || o.tx !== near.tx || o.ty !== near.ty || o.tz !== near.tz)
          continue;
        found += 1;
        const again = wheelZoom(o, f, { ...step, now: 80 }, w, out.gesture);
        expect(again.gesture.anchor).toEqual(zoomFocus(o, 0, 0.5, 2, w).anchor);
      }
    expect(found).toBeGreaterThan(0);
  });

  it.each(["buildings", "towers"] as const)(
    "keeps every wheel step bounded and the eye outside, on random walks through the city, in %s mode",
    (mode) => {
      const w = buildWorld(DOMAINS, FEATURES, "tests", mode);
      const aspect = 2;
      const { dist: home, at } = homeView(w, aspect);
      const farAt = farDistance(w, aspect);
      const tall = [...w.floors].sort(
        (p, q) => floorBox(w, q.index)[1][1] - floorBox(w, p.index)[1][1],
      );
      // A seeded generator: the same walks on every run.
      let seed = mode === "towers" ? 0x7e57 : 0xc17e;
      const rnd = () => {
        seed = (seed + 0x6d2b79f5) | 0;
        let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
      const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rnd() * xs.length)];
      const records = (): Camera =>
        clearOfBuildings(w, {
          ...homeCamera(home, false, at),
          pitch: RECORDS_PITCH,
          dist: recordsDistance(home, farAt),
        });
      const starts: (() => Camera)[] = [
        () => homeCamera(home, false, at),
        () => ({ ...homeCamera(home, false, at), pitch: VIEW.minPitch, yaw: rnd() * 2 * Math.PI }),
        () => {
          const from: Camera = { ...homeCamera(home, false, at), yaw: rnd() * 2 * Math.PI };
          const f = pick(tall.slice(0, 5));
          return { ...from, ...viewOfPlace(w, { kind: "floor", index: f.index }, home, from) };
        },
        records,
        // Steep over the tallest building, where a long gesture must not keep
        // an anchor the camera has passed.
        () => ({ ...homeCamera(home, false, at), yaw: (30 / 32) * 2 * Math.PI, pitch: 1.2 }),
      ];
      const failures: string[] = [];
      const fail = (what: string) => {
        if (failures.length < 8) failures.push(what);
      };
      const finite = (c: Camera) =>
        [c.tx, c.ty, c.tz, c.yaw, c.pitch, c.dist].every((v) => Number.isFinite(v));
      for (let walk = 0; walk < 40; walk += 1) {
        let c = starts[walk % starts.length]();
        if (eyeInside(w, c)) fail(`walk ${walk} starts inside`);
        let gesture: WheelGesture | null = null;
        let now = 0;
        for (let step = 0; step < 200; step += 1) {
          const where = `walk ${walk} step ${step}`;
          const roll = rnd();
          let next: Camera;
          const steep = step === 0 && walk % starts.length === 4;
          if (roll < 0.55 || steep) {
            // A wheel gesture: up to twenty notches at one pointer, one way;
            // from the steep start, at least fourteen in, on the tallest top.
            let nx = rnd() * 2 - 1;
            let ny = rnd() * 2 - 1;
            let deltaY = pick([120, 120, 40, 10]) * (rnd() < 0.5 ? -1 : 1);
            let notches = 1 + Math.floor(rnd() * 20);
            if (steep) [nx, ny, deltaY, notches] = [0, 0.45, -120, 14 + Math.floor(rnd() * 7)];
            const [x, y] = [((nx + 1) / 2) * 800, ((1 - ny) / 2) * 400];
            const factor = Math.exp(-deltaY * 0.0012);
            gesture = null;
            for (let i = 0; i < notches; i += 1) {
              now += 40;
              const out = wheelZoom(c, factor, { x, y, nx, ny, aspect, now }, w, gesture);
              gesture = out.gesture;
              const z = out.camera;
              const at = `${where} notch ${i} (${deltaY} at ${nx.toFixed(2)},${ny.toFixed(2)})`;
              if (!finite(z)) fail(`${at}: not a number`);
              if (eyeInside(w, z)) fail(`${at}: eye inside`);
              if (factor < 1 && c.dist < VIEW.maxDist && !(z.dist > c.dist))
                fail(`${at}: out stuck at ${c.dist}`);
              if (factor > 1 && c.dist > nearestDist(w) && !(z.dist < c.dist) && z !== c)
                fail(`${at}: in went ${c.dist} -> ${z.dist}`);
              const reach = Math.max(c.dist, z.dist);
              if (Math.abs(z.ty - c.ty) > 0.25 * Math.min(c.dist, z.dist) + 1e-9)
                fail(`${at}: ty ${c.ty} -> ${z.ty}`);
              // However the target moves, no farther than the eye's own
              // share of the zoom allows.
              const moved = Math.hypot(z.tx - c.tx, z.ty - c.ty, z.tz - c.tz);
              const bound = ZOOM_BOUND * Math.abs(1 - 1 / factor) * reach;
              if (moved > bound + 1e-9)
                fail(`${at}: target moved ${moved.toFixed(2)} at ${reach.toFixed(1)}`);
              c = z;
            }
            continue;
          }
          if (roll < 0.7) next = pan(c, rnd() * 200 - 100, rnd() * 200 - 100, w);
          else if (roll < 0.85) next = orbit(c, rnd() * 300 - 150, rnd() * 160 - 80, false, w);
          else if (roll < 0.92) next = zoomTo(c, c.dist / pick([1 / 0.75, 0.75]), w);
          else if (roll < 0.97) {
            const f = pick(w.floors);
            const p =
              mode === "towers" && rnd() < 0.5
                ? { kind: "floor" as const, index: f.index, storey: 0 }
                : { kind: "floor" as const, index: f.index };
            next = { ...c, ...viewOfPlace(w, p, home, c) };
          } else next = { ...records(), yaw: c.yaw };
          if (roll >= 0.97) next = clearOfBuildings(w, next);
          if (!finite(next)) fail(`${where}: not a number`);
          if (eyeInside(w, next)) fail(`${where}: eye inside after ${roll.toFixed(2)}`);
          c = next;
        }
      }
      expect(failures).toEqual([]);
    },
  );

  it.each(["buildings", "towers"] as const)(
    "zooming out never backs the eye into a building or a tower behind it, in %s mode",
    (mode) => {
      const w = buildWorld(DOMAINS, FEATURES, "tests", mode);
      const inside: string[] = [];
      for (const b of w.buildings.slice(0, 30))
        for (const yaw of [0, 1.2, 2.5, 4])
          for (const pitch of [VIEW.minPitch, 0.4]) {
            let c: Camera = {
              ...homeCamera(60),
              tx: b.cx,
              ty: 0,
              tz: b.cz,
              yaw,
              pitch,
              dist: nearestDist(w),
              home: undefined,
            };
            if (eyeInside(w, c)) continue;
            for (let i = 0; i < 30; i += 1) {
              c = i % 2 ? zoomTo(c, c.dist * 1.15, w) : zoomAt(c, 1 / 1.15, 0.3, 0.2, 2, w);
              if (eyeInside(w, c)) inside.push(`${b.key} at ${yaw},${pitch} step ${i}`);
            }
          }
      expect(inside.slice(0, 5)).toEqual([]);
    },
  );

  it.each(["buildings", "towers"] as const)(
    "never pans or turns the eye into a building or a tower, in %s mode",
    (mode) => {
      const w = buildWorld(DOMAINS, FEATURES, "tests", mode);
      const inside: string[] = [];
      let refused = 0;
      for (const b of w.buildings.slice(0, 16)) {
        const start: Camera = {
          ...homeCamera(60),
          tx: b.cx,
          ty: 0,
          tz: b.cz,
          pitch: VIEW.minPitch,
          dist: nearestDist(w) * 1.3,
          home: undefined,
        };
        if (eyeInside(w, start)) continue;
        for (const [dx, dy] of [
          [40, 0],
          [-40, 0],
          [0, 40],
          [0, -40],
        ]) {
          let c = start;
          let o = start;
          for (let i = 0; i < 30; i += 1) {
            const p = pan(c, dx, dy, w);
            const t = orbit(o, dx, dy / 4, false, w);
            if (p === c) refused += 1;
            if (t === o) refused += 1;
            c = p;
            o = t;
            if (eyeInside(w, c)) inside.push(`pan ${b.key} ${dx},${dy} step ${i}`);
            if (eyeInside(w, o)) inside.push(`turn ${b.key} ${dx},${dy} step ${i}`);
          }
        }
      }
      expect(inside.slice(0, 5)).toEqual([]);
      // The precondition: some steps would have gone in.
      expect(refused).toBeGreaterThan(0);
    },
  );

  it.each(["buildings", "towers"] as const)(
    "lets the eye out of a building it stands in: zooming out, panning and turning move, in %s mode",
    (mode) => {
      const w = buildWorld(DOMAINS, FEATURES, "tests", mode);
      let checked = 0;
      for (const b of w.buildings.slice(0, 20)) {
        if (!b.floors.length) continue;
        const [lo, hi] = floorBox(w, b.floors[0]);
        // The eye in the middle of the building's first storey or tower.
        const look: Camera = {
          ...homeCamera(60),
          tx: 0,
          ty: 0,
          tz: 0,
          pitch: 0.3,
          dist: nearestDist(w),
          home: undefined,
        };
        const off = eyeOf(look);
        const c: Camera = {
          ...look,
          tx: (lo[0] + hi[0]) / 2 - off[0],
          ty: (lo[1] + hi[1]) / 2 - off[1],
          tz: (lo[2] + hi[2]) / 2 - off[2],
        };
        // The precondition: the eye stands inside.
        if (!eyeInside(w, c)) continue;
        checked += 1;
        expect(zoomTo(c, c.dist * 1.15, w)).not.toBe(c);
        expect(zoomAt(c, 1 / 1.15, 0.2, -0.1, 2, w)).not.toBe(c);
        expect(pan(c, 30, 0, w)).not.toBe(c);
        expect(orbit(c, 30, 0, false, w)).not.toBe(c);
      }
      expect(checked).toBeGreaterThan(3);
    },
  );

  it.each(["buildings", "towers"] as const)(
    "never lets the target jump in height on a pan or a zoom step, in %s mode",
    (mode) => {
      const w = buildWorld(DOMAINS, FEATURES, "tests", mode);
      const jumps: string[] = [];
      const step = (what: string, prev: Camera, next: Camera) => {
        if (Math.abs(next.ty - prev.ty) > 0.25 * Math.max(prev.dist, next.dist))
          jumps.push(`${what}: ty ${prev.ty.toFixed(1)} -> ${next.ty.toFixed(1)}`);
      };
      // Panning sideways from a tall record's storey, at several turns.
      const home = homeView(w, 2).dist;
      const tallest = w.floors.reduce((a, f) =>
        floorBox(w, f.index)[1][1] > floorBox(w, a.index)[1][1] ? f : a,
      );
      for (const yaw of [0, 0.4, VIEW.yaw, 2.4, 3.5, 5]) {
        const from: Camera = { ...homeCamera(home), yaw, home: undefined };
        let c: Camera = {
          ...from,
          ...viewOfPlace(w, { kind: "floor", index: tallest.index }, home, from),
        };
        for (const [dx, dy] of [
          [60, 0],
          [-60, 0],
          [0, 60],
        ])
          for (let i = 0; i < 10; i += 1) {
            const next = pan(c, dx, dy, w);
            step(`pan ${tallest.feature.id} at ${yaw}`, c, next);
            c = next;
          }
      }
      // The wheel, in and out, at several turns, tilts and pointer points.
      for (const yaw of [0, VIEW.yaw, 2.4, 5])
        for (const pitch of [VIEW.minPitch, 0.5, 1.1])
          for (const [nx, ny] of [
            [0, 0],
            [-0.5, 0.5],
            [0.9, -0.5],
            [0.3, 0.9],
          ]) {
            let c: Camera = { ...homeCamera(120), yaw, pitch, home: undefined };
            for (const factor of [Math.exp(120 * 0.0012), Math.exp(-120 * 0.0012)])
              for (let i = 0; i < 30; i += 1) {
                const next = zoomAt(c, factor, nx, ny, 2, w);
                step(`zoom at ${yaw},${pitch},${nx},${ny} step ${i}`, c, next);
                c = next;
              }
          }
      expect(jumps.slice(0, 5)).toEqual([]);
    },
  );

  it.each(["buildings", "towers"] as const)(
    "never takes the eye into a building or a tower, zooming in on facades at any tilt, in %s mode",
    (mode) => {
      const w = buildWorld(DOMAINS, FEATURES, "tests", mode);
      const inside: string[] = [];
      for (const pitch of [VIEW.minPitch, 0.5, 1.1])
        for (const b of w.buildings.slice(0, 12)) {
          // Aimed at the building, the pointer on its facade below the middle.
          let c: Camera = {
            ...homeCamera(60),
            tx: b.cx,
            ty: 0,
            tz: b.cz,
            pitch,
            home: undefined,
          };
          for (const [nx, ny] of [
            [0, -0.05],
            [0.2, 0.1],
            [-0.3, -0.2],
          ]) {
            for (let i = 0; i < 40; i += 1) {
              c = zoomAt(c, Math.exp(120 * 0.0012), nx, ny, 2, w);
              const eye = eyeOf(c);
              for (const f of w.floors) {
                const [lo, hi] = floorBox(w, f.index);
                if (
                  [0, 1, 2].every((k) => eye[k] > lo[k] - VIEW.near && eye[k] < hi[k] + VIEW.near)
                )
                  inside.push(`${f.feature.id} from ${b.key} at ${pitch},${nx},${ny} step ${i}`);
              }
            }
          }
        }
      expect(inside.slice(0, 5)).toEqual([]);
    },
  );

  it.each([
    ["with reduced motion", true],
    ["with motion", false],
  ])("keeps the building under the pointer on a wheel step, %s", async (_, reduced) => {
    withGl();
    const props = {
      domains: D,
      features: F,
      selected: null,
      onSelect: jest.fn(),
      onOpenDomain: jest.fn(),
      onOpenCapability: jest.fn(),
    };
    renderEnglish(
      reduced ? (
        <div data-motion="reduced">
          <City3D {...props} />
        </div>
      ) : (
        <City3D {...props} />
      ),
    );
    size(canvasOf());
    await frame();
    // The probe is a point just under the roof of a building off the middle.
    const before = JSON.parse(scene().getAttribute("data-probe")!);
    expect(Math.hypot(before.x - 400, before.y - 200)).toBeGreaterThan(20);
    for (const deltaY of [-120, -120, 120]) {
      act(() => {
        scene().dispatchEvent(
          new WheelEvent("wheel", {
            deltaY,
            clientX: before.x,
            clientY: before.y,
            bubbles: true,
            cancelable: true,
          }),
        );
      });
      await frame();
      const after = JSON.parse(scene().getAttribute("data-probe")!);
      expect(after.path).toBe(before.path);
      expect(Math.abs(after.x - before.x)).toBeLessThanOrEqual(1.5);
      expect(Math.abs(after.y - before.y)).toBeLessThanOrEqual(1.5);
    }
    expect(Number(scene().getAttribute("data-zoom"))).toBeGreaterThan(1);
  });
});

it("turns by a drag that may not take the eye into a building", async () => {
  withGl();
  const turn = jest.spyOn(scene3d, "orbit");
  city();
  size(canvasOf());
  await frame();
  fireEvent.pointerDown(scene(), { pointerId: 1, button: 0, clientX: 400, clientY: 200 });
  fireEvent.pointerMove(scene(), { pointerId: 1, clientX: 460, clientY: 200 });
  fireEvent.pointerUp(scene(), { pointerId: 1, clientX: 460, clientY: 200 });
  await frame();
  expect(turn).toHaveBeenCalled();
  for (const call of turn.mock.calls)
    expect(call[4]).toEqual(expect.objectContaining({ mode: "buildings" }));
});

it("flies to what Enter chooses from the turn the view has", async () => {
  withGl();
  const view = jest.spyOn(scene3d, "viewOfPlace");
  city();
  size(canvasOf());
  await frame();
  // Turned away from the home turn first: the flight starts from this turn.
  for (let i = 0; i < 2; i += 1) {
    fireEvent.keyDown(scene(), { key: "ArrowRight" });
    await frame();
  }
  const turned = VIEW.yaw - 2 * 30 * VIEW.turnPerPx;
  fireEvent.keyDown(scene(), { key: "Enter" });
  await frame();
  expect(view).toHaveBeenCalled();
  for (const call of view.mock.calls) expect(call[3]!.yaw).toBeCloseTo(turned, 6);
});

it("keeps pins clear of the foot row as wide as the page measures it", async () => {
  withGl();
  jest.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(214);
  jest.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(184);
  const pins = jest.spyOn(scene3d, "pinsOf");
  city({ labels: "pin" });
  size(canvasOf());
  await frame();
  expect(pins).toHaveBeenCalled();
  expect(pins.mock.calls.at(-1)![6]).toEqual(expect.objectContaining({ foot: { w: 214, h: 184 } }));
});

it("keeps the towers' cells while the time slider moves", async () => {
  withGl();
  const build = jest.spyOn(scene3d, "buildWorld");
  const dates = ["2026-01-01", "2026-03-01"];
  const dated = F.map((f, i) => ({ ...f, createdAt: i < 2 ? dates[0] : dates[1] }));
  renderEnglish(
    <ProductPage
      domains={D}
      features={dated}
      view="city"
      cityMode="towers"
      onCityMode={jest.fn()}
      time={{ dates, index: 0 }}
    />,
  );
  await frame();
  const [, shown, , mode] = build.mock.calls.at(-1)!;
  expect(mode).toBe("towers");
  // The precondition: the slider hides some records.
  expect(shown.length).toBeLessThan(dated.length);
  // Every tower keeps the cell it has today.
  const early = buildWorld(D, shown, "tests", "towers");
  const today = buildWorld(D, dated, "tests", "towers");
  for (const f of early.floors) {
    const now = today.floors.find((g) => g.feature.id === f.feature.id)!;
    expect(f.tower!.cell).toBeCloseTo(now.tower!.cell, 9);
    // As close as the plan's records stand.
    expect(f.tower!.cell).toBeCloseTo(RECORD_STEP * PLAN_SCALE, 9);
    expect(f.tower!.x1 - f.tower!.x0).toBeCloseTo(now.tower!.x1 - now.tower!.x0, 9);
  }
});

it("puts Reset left of the compass and the map's controls, at the foot on the right", async () => {
  withGl();
  renderEnglish(<ProductPage domains={D} features={F} view="city" />);
  await frame();
  const reset = screen.getByTestId("city-fit");
  const tools = reset.parentElement!;
  expect(tools).toHaveClass("t-a-city3d__tools");
  expect([...tools.children].map((e) => e.getAttribute("data-testid") ?? e.className)).toEqual([
    "city-fit",
    "t-a-city3d__compass",
    "t-a-city3d__bar t-raised",
  ]);
  // The row stands on the scene's foot, every part on the same line.
  const css = readFileSync(join(__dirname, "../styles/frame.css"), "utf8");
  const rule = css.slice(css.indexOf(".t-a-city3d__tools {"));
  expect(rule.slice(0, rule.indexOf("}"))).toMatch(/bottom: 10px;[\s\S]*align-items: flex-end;/);
  // Pins keep clear of where the row and the column stand.
  const boxes = controlBoxes(1440, 400);
  const covers = (r: { x0: number; x1: number; y0: number; y1: number }) =>
    boxes.some((b) => b.x0 <= r.x0 && b.x1 >= r.x1 && b.y0 <= r.y0 && b.y1 >= r.y1);
  expect(covers({ x0: 1440 - 172, x1: 1440, y0: 400 - 46, y1: 400 })).toBe(true);
  expect(covers({ x0: 1440 - 44, x1: 1440, y0: 400 - 194, y1: 400 })).toBe(true);
  // A row measured wider, as with the longer German label of Reset, is kept
  // clear as wide as it is.
  const german = controlBoxes(1440, 400, { foot: { w: 214, h: 184 } });
  expect(
    german.some((b) => b.x0 <= 1440 - 10 - 214 && b.y0 <= 400 - 46 && b.x1 >= 1440 && b.y1 >= 400),
  ).toBe(true);
});

it("puts the width switch below the city's full screen button, and beside the view's switches elsewhere", async () => {
  withGl();
  const onWidth = jest.fn();
  const props = { domains: D, features: F, view: "city" as const, onWidth, width: "wide" as const };
  const { rerender } = renderEnglish(<ProductPage {...props} />);
  await frame();
  const bar = screen.getByRole("toolbar", { name: "Map controls" });
  const buttons = within(bar).getAllByRole("button");
  expect(buttons.at(-2)).toBe(screen.getByTestId("city-full-screen"));
  expect(buttons.at(-1)).toBe(screen.getByTestId("product-width"));
  expect(screen.getAllByTestId("product-width")).toHaveLength(1);
  expect(screen.getByTestId("product")).toHaveAttribute("data-width", "wide");
  fireEvent.click(screen.getByTestId("product-width"));
  expect(onWidth).toHaveBeenLastCalledWith("max");
  rerender(<ProductPage {...props} view="list" />);
  expect(screen.queryByRole("toolbar", { name: "Map controls" })).not.toBeInTheDocument();
  expect(screen.getAllByTestId("product-width")).toHaveLength(1);
  // In the city's full screen the page's width means nothing: no switch.
  rerender(<ProductPage {...props} />);
  fireEvent.click(screen.getByRole("button", { name: "Full screen" }));
  expect(screen.getByTestId("city-map")).toHaveAttribute("data-full", "true");
  expect(screen.queryByTestId("product-width")).not.toBeInTheDocument();
  fireEvent.keyDown(window, { key: "Escape" });
  expect(screen.getByTestId("product-width")).toBeInTheDocument();
  // Without a handler there is no switch.
  rerender(<ProductPage {...props} onWidth={undefined} />);
  expect(screen.queryByTestId("product-width")).not.toBeInTheDocument();
});

/** Nearer than "Areas": grey storeys, the windows carry the colours. ------------------------- */

describe("grey storeys", () => {
  const LIGHT: Record<string, string> = {
    "--t-bg-surface": "#ffffff",
    "--t-bg-float": "#ffffff",
    "--t-fg-faint": "#a6adbc",
    "--t-bg-ground": "#f3f5f9",
    "--t-intent-ok": "#1f8a5b",
    "--t-intent-warn": "#c4511f",
  };
  const DARK: Record<string, string> = {
    "--t-bg-surface": "#171b24",
    "--t-bg-float": "#20252f",
    "--t-fg-faint": "#4b5262",
    "--t-bg-ground": "#0b0d12",
    "--t-intent-ok": "#3fb27f",
    "--t-intent-warn": "#e07040",
  };

  it.each([
    ["light", LIGHT, false],
    ["dark", DARK, true],
  ])("gives every storey a neutral grey facade in the %s theme", (_, tokens, dark) => {
    const p = paletteOf((name) => tokens[name] ?? "", dark);
    const [l, c] = oklchOf(p.facade);
    const [body] = oklchOf(dark ? p.body : p.surface);
    const [line] = oklchOf(p.faint);
    // Neutral: no chroma, unlike the good colour the windows wear.
    expect(c).toBeLessThan(0.002);
    expect(oklchOf(p.ok)[1]).toBeGreaterThan(0.05);
    // Between the page's surface and its faint text, so it reads on both themes.
    expect(l).toBeGreaterThan(Math.min(body, line));
    expect(l).toBeLessThan(Math.max(body, line));
    // The same facade for every record, whatever its share or lens.
    const world = buildWorld(D, F);
    expect(new Set(world.floors.map(() => p.facade.join()))).toHaveProperty("size", 1);
  });

  it("draws the facade grey at Capabilities and Records, the windows in their states or lens colours", async () => {
    const { log, uniform3fv } = withGl();
    city();
    size(canvasOf());
    await frame();
    const source = log
      .filter(([key]) => key === "shaderSource")
      .map(([, args]) => String(args[1]))
      .join("\n");
    // Both looks, the plan's and the city's, take the facade at full detail.
    expect(source.match(/vec3 fill = storeyFacade\(\);/g)).toHaveLength(2);
    expect(source).toContain("return mix(vWhole, bare ? vTint : uFacade, uDetail);");
    expect(source).not.toMatch(/mix\(vWhole, vTint/);
    // The windows alone carry colour: a scenario's state, or the lens colour.
    expect(source).toContain(
      "vec3 glass = lens ? vTint : (proven ? uOk : (unbacked ? uRest : uWarn));",
    );
    expect(source).toContain("return roof ? look : storeyWindows(look);");
    expect(source).toContain("if (side) colour = storeyWindows(colour);");
    // A chosen storey stands out in the signal colour in both looks.
    expect(source).toContain("look = mix(look, uSignal, 0.4 * mine);");
    expect(source).toContain("if (chosenStorey()) colour = mix(colour, uSignal, 0.45);");
    expect(source).toContain(
      "return same(vPlace.y, uFloor) && (uTowers < 0.5 || ofStorey(uStorey));",
    );
    // The facade the shader gets is the palette's.
    const facade = uniform3fv.mock.calls.find(([name]) => name === "uFacade")![1];
    const [, chroma] = oklchOf([...facade] as Rgb);
    expect(chroma).toBeLessThan(0.002);
    for (const level of ["Capabilities", "Records"]) {
      fireEvent.click(screen.getByRole("radio", { name: level }));
      await frame();
      expect(scene()).toHaveAttribute("data-detail", "1");
    }
  });

  it("encodes the scenario states of a storey's windows in Test coverage", () => {
    const world = buildWorld(D, F);
    const mesh = meshOf(world);
    const looks = new Map<number, number[]>();
    for (let i = 0; i < mesh.length; i += CITY_STRIDE)
      if (mesh[i + 9] >= 0) looks.set(mesh[i + 9], [...mesh.slice(i + 13, i + 16)]);
    for (const f of world.floors) {
      const c = countStates(f.windows);
      expect(looks.get(f.index)).toEqual([f.windows.length, c.proven, c.unbacked]);
    }
  });
});

it("lets one detail value decide windows and building colour together, at every tilt and zoom", async () => {
  const { log } = withGl();
  city();
  size(canvasOf());
  await frame();
  const source = log
    .filter(([key]) => key === "shaderSource")
    .map(([, args]) => String(args[1]))
    .join("\n");
  // The windows' share of the picture and the facade's blend from the
  // building's one colour are the same uniform, and nothing else hides the
  // windows: not the plan's look, not the tilt.
  const windows = source.slice(
    source.indexOf("vec3 storeyWindows"),
    source.indexOf("vec3 driftDot"),
  );
  expect(windows).toContain("return mix(colour, glass, inside * uDetail);");
  expect(windows).toContain("if (count < 0.5 || uDetail <= 0.0) return colour;");
  expect(windows).not.toMatch(/Flat|pitch/);
  expect(source.match(/vec3 fill = storeyFacade\(\);/g)).toHaveLength(2);
  expect(source.match(/mix\(vWhole, [^;]*uDetail\)/g)).toHaveLength(1);
  // The plan's look draws the windows as the city's does.
  expect(source).toContain("return roof ? look : storeyWindows(look);");
  const last = (name: string) =>
    log.filter(([key, args]) => key === "uniform1f" && args[0] === name).at(-1)![1][1] as number;
  const samples: { level: string; detail: number; flat: number }[] = [];
  for (const level of ["Areas", "Capabilities", "zoom", "Records"]) {
    if (level === "zoom") {
      fireEvent.click(screen.getByRole("radio", { name: "Capabilities" }));
      await frame();
      fireEvent.keyDown(scene(), { key: "+" });
      fireEvent.keyDown(scene(), { key: "+" });
    } else fireEvent.click(screen.getByRole("radio", { name: level }));
    await frame();
    // From the steepest tilt to the lowest, in five steps.
    for (let i = 0; i < 40; i += 1) fireEvent.keyDown(scene(), { key: "ArrowDown" });
    await frame();
    const details = new Set<number>();
    for (let step = 0; step < 5; step += 1) {
      if (step) for (let i = 0; i < 12; i += 1) fireEvent.keyDown(scene(), { key: "ArrowUp" });
      await frame();
      const detail = last("uDetail");
      expect(Number(scene().getAttribute("data-detail"))).toBeCloseTo(detail, 2);
      details.add(detail);
      samples.push({ level, detail, flat: last("uFlat") });
    }
    // The tilt changes the plan's look but never the detail.
    expect(details.size).toBe(1);
  }
  expect(samples.filter((x) => x.level === "Areas").every((x) => x.detail === 0)).toBe(true);
  expect(samples.filter((x) => x.level !== "Areas").every((x) => x.detail === 1)).toBe(true);
  // The sweep did pass through the plan's look and out of it.
  expect(new Set(samples.map((x) => Math.round(x.flat * 10))).size).toBeGreaterThan(1);
});

it("does not scroll when the page is gone before the frame, nor for a step the page did not take", async () => {
  withGl();
  const scroll = jest.fn();
  const original = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = scroll;
  try {
    // Gone before the frame: the frame is cancelled.
    let page = renderEnglish(
      <ProductPage domains={D} features={F} view="treemap" width="standard" onWidth={() => {}} />,
    );
    fireEvent.click(screen.getByTestId("product-width"));
    page.rerender(
      <ProductPage domains={D} features={F} view="treemap" width="wide" onWidth={() => {}} />,
    );
    page.unmount();
    await frame();
    expect(scroll).not.toHaveBeenCalled();
    // A step asked for but not taken (the page kept its width): a later
    // change from elsewhere to another step does not scroll.
    page = renderEnglish(
      <ProductPage domains={D} features={F} view="treemap" width="standard" onWidth={() => {}} />,
    );
    fireEvent.click(screen.getByTestId("product-width"));
    await frame();
    page.rerender(
      <ProductPage domains={D} features={F} view="treemap" width="max" onWidth={() => {}} />,
    );
    await frame();
    expect(scroll).not.toHaveBeenCalled();
    page.unmount();
  } finally {
    Element.prototype.scrollIntoView = original;
  }
});

it.each([
  ["smoothly with motion", false, "smooth"],
  ["at once with reduced motion", true, "auto"],
])(
  "brings the stage under the bars when the reader steps the width, %s, and never on load",
  async (_, reduced, behavior) => {
    withGl();
    const scroll = jest.fn();
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scroll;
    try {
      function Page({ start }: { start: "standard" | "max" }) {
        const [width, setWidth] = useState<"standard" | "wide" | "max">(start);
        return (
          <ProductPage domains={D} features={F} view="treemap" width={width} onWidth={setWidth} />
        );
      }
      const wrap = (start: "standard" | "max") =>
        reduced ? (
          <div data-motion="reduced">
            <Page start={start} />
          </div>
        ) : (
          <Page start={start} />
        );
      // A stored step is laid out without moving the page.
      const loaded = renderEnglish(wrap("max"));
      await frame();
      expect(screen.getByTestId("product")).toHaveAttribute("data-width", "max");
      expect(scroll).not.toHaveBeenCalled();
      loaded.unmount();

      renderEnglish(wrap("standard"));
      await frame();
      for (const step of ["wide", "max", "standard"]) {
        fireEvent.click(screen.getByTestId("product-width"));
        await frame();
        expect(screen.getByTestId("product")).toHaveAttribute("data-width", step);
        expect(scroll.mock.contexts.at(-1)).toBe(screen.getByTestId("product-stage"));
        expect(scroll).toHaveBeenLastCalledWith({ block: "start", behavior });
      }
      expect(scroll).toHaveBeenCalledTimes(3);
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  },
);

it("gives a count-lens storey without scenarios its lens colour on the facade", async () => {
  const { log } = withGl();
  const features = F.map((feature, i) =>
    i === 0 ? { ...feature, scenarios: 0, proven: 0, fixCount: 9 } : feature,
  );
  const world = buildWorld(D, features, "fixes");
  const bare = world.floors.find((f) => f.feature.id === F[0].id)!;
  // The precondition: no window to wear the lens colour, which is band 8–19.
  expect(bare.windows).toHaveLength(0);
  expect(bare.lensColour).toBe(3);
  const p = paletteOf(() => "");
  const mesh = meshOf(world, (f) => planTint(p, f));
  let encoded: number[] | undefined;
  for (let i = 0; i < mesh.length; i += CITY_STRIDE)
    if (mesh[i + 9] === bare.index) encoded = [...mesh.slice(i + 13, i + 19)];
  // No windows, a count lens, and the lens colour as its tint.
  expect(encoded).toEqual([0, -1, 0, ...p.storeys[3].map((x) => Math.fround(x))]);
  city({ lens: "fixes", features });
  size(canvasOf());
  await frame();
  const source = log
    .filter(([key]) => key === "shaderSource")
    .map(([, args]) => String(args[1]))
    .join("\n");
  // That storey's facade takes its tint, every other storey's stays grey.
  const facade = source.slice(source.indexOf("vec3 storeyFacade"), source.indexOf("float hash"));
  expect(facade).toContain("bool bare = vLook.z < -0.5 && vLook.y < 0.5;");
  expect(facade).toContain("return mix(vWhole, bare ? vTint : uFacade, uDetail);");
});

it("stays within the eight vertex attributes WebGL 1 promises", async () => {
  const { log } = withGl();
  city();
  size(canvasOf());
  await frame();
  const vertex = log
    .filter(([key]) => key === "shaderSource")
    .map(([, args]) => String(args[1]))
    .find((source) => source.includes("gl_Position"))!;
  const attributes = vertex.match(/^attribute /gm) ?? [];
  expect(attributes.length).toBeGreaterThan(0);
  expect(attributes.length).toBeLessThanOrEqual(8);
  // The record's drift and its media windows ride in the face's size, which
  // keeps the stride.
  expect(vertex).toContain("attribute vec3 aSize;");
  expect(vertex).toContain("vDrift = aSize.z - 2.0 * media;");
  const pointers = log.filter(([key]) => key === "vertexAttribPointer").map(([, a]) => a);
  expect(pointers).toContainEqual([0, 3, 0, false, CITY_STRIDE * 4, 19 * 4]);
});

it("reaches Areas in a product whose threshold lies beyond the farthest view", () => {
  const farAt = VIEW.maxDist * 5;
  // No detail at the farthest view, all of it well before.
  expect(detailOf(VIEW.maxDist, farAt)).toBe(0);
  expect(detailOf(VIEW.maxDist * (1 - 2 * DETAIL_BAND), farAt)).toBe(1);
  // An ordinary product keeps its band around its own threshold.
  expect(detailOf(100 * (1 + DETAIL_BAND), 100)).toBe(0);
  expect(detailOf(100 * (1 - DETAIL_BAND), 100)).toBe(1);
  // The level agrees with the detail: the farthest view is "Areas".
  expect(levelOf(VIEW.maxDist, 1200)).toBe("far");
  expect(levelOf(VIEW.maxDist, farAt)).toBe("far");
  expect(levelOf(VIEW.maxDist * (1 - 2 * DETAIL_BAND), farAt)).toBe("mid");
  expect(levelOf(101, 100)).toBe("far");
});

it("flies to Areas in a product with one capability of 300 records, no farther than the view may go", async () => {
  const { uniformMatrix4fv } = withGl();
  let clock = 0;
  jest.spyOn(performance, "now").mockImplementation(() => (clock += 1000));
  const features = Array.from({ length: 300 }, (_, i) => ({ ...F[0], id: `${F[0].id}-${i}` }));
  const world = buildWorld(D, features);
  // The precondition: this product's threshold lies beyond the farthest view.
  expect(farDistance(world, 2)).toBeGreaterThan(VIEW.maxDist);
  city({ features });
  size(canvasOf());
  await frame();
  fireEvent.click(screen.getByRole("radio", { name: "Areas" }));
  for (let i = 0; i < 3; i += 1) await frame();
  expect(scene()).toHaveAttribute("data-level", "far");
  expect(scene()).toHaveAttribute("data-detail", "0");
  expect(screen.getByRole("radio", { name: "Areas" })).toHaveAttribute("aria-checked", "true");
  // At the farthest view, not beyond it: zooming out goes no farther.
  const matrix = () => [...uniformMatrix4fv.mock.lastCall![2]];
  const before = matrix();
  fireEvent.keyDown(scene(), { key: "-" });
  await frame();
  expect(matrix()).toEqual(before);
});

it("reports the lens colour for the windows the probe sees in a count lens", async () => {
  withGl();
  // Every storey colour differs from the scenario states' colours.
  const tokens = new Map<string, string>([
    ["--t-intent-ok", "rgb(0, 200, 0)"],
    ["--t-intent-warn", "rgb(200, 0, 0)"],
    ...STOREY_COLOURS.map((name, i): [string, string] => [name, `rgb(${i * 20 + 10}, 40, 220)`]),
  ]);
  const computed = window.getComputedStyle.bind(window);
  jest.spyOn(window, "getComputedStyle").mockImplementation((element, pseudo) => {
    const style = computed(element, pseudo);
    const value = style.getPropertyValue.bind(style);
    style.getPropertyValue = (name: string) => tokens.get(name) ?? value(name);
    return style;
  });
  const features = F.map((feature, i) => ({ ...feature, fixCount: [2, 9, null, null][i] }));
  const world = buildWorld(D, features, "fixes");
  city({ lens: "fixes", features });
  size(canvasOf());
  await frame();
  fireEvent.click(screen.getByRole("radio", { name: "Records" }));
  for (let i = 0; i < 40; i += 1) await frame();
  expect(scene()).toHaveAttribute("data-level", "near");
  const probe = JSON.parse(scene().getAttribute("data-probe")!);
  const floor = world.floors.find((f) => f.feature.id === probe.path)!;
  // The precondition: the probe sees a measured storey's windows.
  expect(floor.lensColour).not.toBeNull();
  expect(probe.windows.length).toBeGreaterThan(0);
  const p = paletteOf((name) => tokens.get(name) ?? "");
  const rgb = p.storeys[floor.lensColour!].map((v) => Math.round(v * 255));
  for (const w of probe.windows) expect(w.rgb).toEqual(rgb);
});

it.each([
  ["flying", false],
  ["with reduced motion", true],
])(
  "takes each level chip to a fixed view centred like Reset, from a panned and turned view, %s",
  async (_, reduced) => {
    withGl();
    jest
      .spyOn(window, "matchMedia")
      .mockImplementation(
        (query: string) =>
          ({ matches: reduced && query.includes("reduce"), media: query }) as MediaQueryList,
      );
    // A flight's clock runs a second a frame, so each flight lands in a frame.
    let clock = 0;
    jest.spyOn(performance, "now").mockImplementation(() => (clock += 1000));
    city();
    size(canvasOf());
    await frame();
    const settle = async () => {
      for (let i = 0; i < 3; i += 1) await frame();
    };
    // Everything that tells one camera from another: its angles, distance,
    // and where the probe's point lands on the screen.
    const view = () => {
      const probe = JSON.parse(scene().getAttribute("data-probe")!);
      return ["level", "yaw", "pitch", "zoom"]
        .map((k) => scene().getAttribute("data-" + k))
        .concat([probe.path, probe.x, probe.y].map(String))
        .join(" ");
    };
    const degrees = (r: number) => String(Math.round((r * 180) / Math.PI));
    // Each level's own tilt; every level at the home turn.
    const pitches: Record<string, number> = {
      Areas: VIEW.pitch,
      Capabilities: VIEW.pitch,
      Records: RECORDS_PITCH,
    };
    const fixed = new Map<string, string>();
    for (const level of ["Areas", "Capabilities", "Records"]) {
      // From the home view…
      fireEvent.click(screen.getByRole("button", { name: "Reset" }));
      await settle();
      fireEvent.click(screen.getByRole("radio", { name: level }));
      await settle();
      fixed.set(level, view());
      const angles = () => [scene().getAttribute("data-yaw"), scene().getAttribute("data-pitch")];
      expect(angles()).toEqual([degrees(VIEW.yaw), degrees(pitches[level])]);
      // …and from a view panned, turned and tilted away, the same view.
      fireEvent.keyDown(scene(), { key: "ArrowLeft" });
      fireEvent.keyDown(scene(), { key: "ArrowUp" });
      fireEvent.click(screen.getByRole("button", { name: "Turn right" }));
      fireEvent.keyDown(scene(), { key: "ArrowUp", shiftKey: true });
      await settle();
      expect(view()).not.toBe(fixed.get(level));
      fireEvent.click(screen.getByRole("radio", { name: level }));
      await settle();
      expect(view()).toBe(fixed.get(level));
      // Enter on the chip already chosen brings its view back too.
      fireEvent.click(screen.getByRole("button", { name: "Turn left" }));
      await settle();
      expect(view()).not.toBe(fixed.get(level));
      act(() => screen.getByRole("radio", { name: level }).focus());
      await userEvent.keyboard("{Enter}");
      await settle();
      expect(view()).toBe(fixed.get(level));
      expect(angles()).toEqual([degrees(VIEW.yaw), degrees(pitches[level])]);
    }
    // Records is low and side-on, within the tilt the view allows.
    expect(RECORDS_PITCH).toBeGreaterThan(VIEW.minPitch);
    expect(RECORDS_PITCH).toBeLessThan(VIEW.pitch / 1.5);
    expect(fixed.get("Areas")).toMatch(/^far /);
    expect(fixed.get("Capabilities")).toMatch(/^mid /);
    expect(fixed.get("Records")).toMatch(/^near /);
    // Capabilities is the Reset view itself.
    fireEvent.keyDown(scene(), { key: "ArrowLeft" });
    fireEvent.click(screen.getByRole("button", { name: "Reset" }));
    await settle();
    expect(view()).toBe(fixed.get("Capabilities"));
  },
);

it.each([
  ["English", "en"],
  ["German", "de"],
])("shows the legend of the level the reader is at, in %s", async (_, language) => {
  withGl();
  let clock = 0;
  jest.spyOn(performance, "now").mockImplementation(() => (clock += 1000));
  const text = (key: string) =>
    ((language === "de" ? de : en).ui["screens-frame"] as Record<string, string>)[key];
  const draw = language === "de" ? renderInGerman : renderEnglish;
  const settle = async () => {
    for (let i = 0; i < 3; i += 1) await frame();
  };
  const { rerender } = draw(<City3D domains={D} features={F} selected={null} />);
  size(canvasOf());
  await settle();
  const legend = () => screen.getByTestId("city-legend");
  const areas = [
    "city3d-test-0-100",
    "city3d-planned",
    "city3d-no-scenarios",
    "city3d-height-records",
  ];
  const storeys = [
    "city3d-planned",
    "city3d-deprecated",
    "city3d-drift",
    "city3d-storey-feature-window-scenario",
  ];
  const radio = (key: string) => screen.getByRole("radio", { name: text(key) });
  // At "Areas": the ramp of the buildings' colour, the planning wash, no
  // scenarios, and what the height says.
  fireEvent.click(radio("city3d-areas"));
  await settle();
  expect(scene()).toHaveAttribute("data-level", "far");
  expect(legend()).toHaveAttribute("data-level", "areas");
  for (const key of areas) expect(legend()).toHaveTextContent(text(key));
  expect(legend().querySelector(".t-a-legend__ramp")).not.toBeNull();
  expect(legend().querySelector(".t-a-city3d__pane")).toBeNull();
  expect(legend()).not.toHaveTextContent(text("city3d-storey-feature-window-scenario"));
  // Nearer: grey storeys, so the windows' states and the drift dot instead.
  for (const level of ["city3d-capabilities", "city3d-records"]) {
    fireEvent.click(radio(level));
    await settle();
    expect(legend()).toHaveAttribute("data-level", "storeys");
    for (const key of storeys) expect(legend()).toHaveTextContent(text(key));
    expect(legend().querySelectorAll(".t-a-city3d__pane")).toHaveLength(3);
    expect(legend().querySelector(".t-a-legend__drift")).not.toBeNull();
    expect(legend().querySelector(".t-a-legend__ramp")).toBeNull();
  }
  // A count lens keeps its bands at every level.
  rerender(<City3D domains={D} features={F} selected={null} lens="fixes" />);
  for (const level of ["city3d-areas", "city3d-capabilities", "city3d-records"]) {
    fireEvent.click(radio(level));
    await settle();
    expect(screen.getByTestId("storey-legend")).toHaveTextContent("1–2");
    expect(screen.queryByTestId("city-legend")).not.toBeInTheDocument();
    // The drift dot is drawn nearer than "Areas" in every lens; the count
    // colour takes the place of the lifecycle's hatching, so none is named.
    const bands = screen.getByTestId("storey-legend");
    expect(!!bands.querySelector(".t-a-legend__drift")).toBe(level !== "city3d-areas");
    expect(bands.querySelector(".t-a-city3d__hatch")).toBeNull();
  }
});

it("draws the legend's ramp and swatches from the tokens the city's colours come from", () => {
  const css = readFileSync(join(__dirname, "../styles/frame.css"), "utf8").replace(/\s+/g, " ");
  // The ramp interpolates in OKLCH between the plan's tones, as cityMix does
  // between the palette's ok and warn (read from --atlas-city-ok and --atlas-city-warn).
  expect(css).toContain(
    ".t-a-legend__ramp { display: inline-block; width: 56px; height: 8px; border-radius: var(--t-radius-pill); background: linear-gradient(90deg in oklch, var(--atlas-city-warn), var(--atlas-city-ok)); }",
  );
  expect(css).toMatch(/\.t-a-legend__plan \{[^}]*background: var\(--t-intent-plan-wash\)/);
  expect(css).toMatch(/\.t-a-legend__none \{ background: var\(--t-fg-faint\); \}/);
  // The drift dot and the deprecated hatch in the shader's warning tone
  // (uWarn is cityTone of --t-intent-warn, which --atlas-city-warn carries).
  expect(css).toMatch(
    /\.t-a-legend__drift \{[^}]*background: var\(--atlas-city-warn\);[^}]*var\(--t-bg-ground\)/,
  );
  expect(css).toMatch(
    /\.t-a-city3d__hatch\[data-kind="deprecated"\] \{ background: repeating-linear-gradient\( ?45deg, var\(--atlas-city-warn\)/,
  );
  // The city draws no dashed edge at "Areas": its planned swatch is the wash alone.
  expect(css).toContain(".t-a-legend__plan--wash { box-shadow: none; }");
  // The palette reads the same tokens.
  const tokens = new Map([
    ["--t-intent-plan-wash", "rgb(10, 20, 30)"],
    ["--t-fg-faint", "rgb(40, 50, 60)"],
    ["--t-bg-ground", "rgb(70, 80, 90)"],
  ]);
  const p = paletteOf((name) => tokens.get(name) ?? "");
  expect(p.planWash.map((v) => Math.round(v * 255))).toEqual([10, 20, 30]);
  expect(p.faint.map((v) => Math.round(v * 255))).toEqual([40, 50, 60]);
  expect(p.paper.map((v) => Math.round(v * 255))).toEqual([70, 80, 90]);
});

/** Towers mode: a tower per record, a storey per scenario. ----------------------------------- */

describe("Towers mode", () => {
  const towers = (lens: "tests" | "fixes" = "tests", features = F) =>
    buildWorld(D, features, lens, "towers");

  it("stands one tower per record on its capability's block, a storey per scenario", () => {
    const world = towers();
    // The same districts, capabilities and records as Buildings.
    expect(world.buildings.map((b) => b.key)).toEqual(W.buildings.map((b) => b.key));
    expect(world.floors.map((f) => f.feature.id)).toEqual(W.floors.map((f) => f.feature.id));
    for (const f of world.floors) {
      const t = f.tower!;
      const b = world.buildings[f.building];
      // On its block, and as tall as its scenarios.
      expect(t.x0).toBeGreaterThanOrEqual(b.lot.x0);
      expect(t.x1).toBeLessThanOrEqual(b.lot.x1);
      expect(t.z0).toBeGreaterThanOrEqual(b.lot.z0);
      expect(t.z1).toBeLessThanOrEqual(b.lot.z1);
      expect(t.top).toBeCloseTo(PLAN_FLOOR + Math.max(1, f.feature.scenarios) * TOWER_STOREY);
      expect(floorBox(world, f.index)).toEqual([
        [t.x0, PLAN_FLOOR, t.z0],
        [t.x1, t.top, t.z1],
      ]);
    }
    // The two towers of the cart stand apart, with a gap between them.
    const [a, b] = world.buildings[0].floors.map((i) => world.floors[i].tower!);
    const apart = Math.max(b.x0 - a.x1, a.x0 - b.x1, b.z0 - a.z1, a.z0 - b.z1);
    expect(apart).toBeGreaterThan(0);
    // The building is the room its towers take.
    expect(world.buildings[0].top).toBeCloseTo(Math.max(a.top, b.top));
    // Buildings mode has no towers.
    expect(W.floors.every((f) => f.tower === undefined)).toBe(true);
  });

  it("packs many towers in a grid that stays on the block", () => {
    const area = { x0: 0, x1: 10, z0: 0, z1: 5 };
    const grid = towerGrid(area, 18);
    expect(grid).toHaveLength(18);
    for (const r of grid) {
      expect(r.x0).toBeGreaterThanOrEqual(0);
      expect(r.x1).toBeLessThanOrEqual(10);
      expect(r.z0).toBeGreaterThanOrEqual(0);
      expect(r.z1).toBeLessThanOrEqual(5);
    }
    // No two overlap.
    for (let i = 0; i < grid.length; i += 1)
      for (let j = i + 1; j < grid.length; j += 1) {
        const [p, q] = [grid[i], grid[j]];
        expect(p.x1 <= q.x0 || q.x1 <= p.x0 || p.z1 <= q.z0 || q.z1 <= p.z0).toBe(true);
      }
    expect(towerGrid(area, 0)).toEqual([]);
  });

  it("builds a tower's storeys without windows, each in the tower's one colour by its tested share", () => {
    const world = towers();
    const p = {
      ...paletteOf(() => ""),
      ok: [0, 1, 0],
      warn: [1, 0, 0],
      planWash: [0.2, 0.3, 0.9],
      faint: [0.5, 0.5, 0.5],
    } as Palette;
    const mesh = meshOf(world, (f) => planTint(p, f));
    const storeys = new Map<number, Set<number>>();
    for (let i = 0; i < mesh.length; i += CITY_STRIDE) {
      const fi = mesh[i + 9];
      if (fi < 0) continue;
      const f = world.floors[fi];
      // No windows: no scenarios on its sides, in the lens look.
      expect([...mesh.slice(i + 13, i + 16)]).toEqual([0, -1, 0]);
      // Its tint and its whole are the tower's colour.
      const colour = [...planTint(p, f)].map((x) => Math.fround(x));
      expect([...mesh.slice(i + 16, i + 19)]).toEqual(colour);
      expect([...mesh.slice(i + 22, i + 25)]).toEqual(colour);
      if (!storeys.has(fi)) storeys.set(fi, new Set());
      storeys.get(fi)!.add(mesh[i + 11]);
    }
    for (const f of world.floors)
      expect(storeys.get(f.index)!.size).toBe(Math.max(1, f.feature.scenarios));
    // The colour: the share with a test through cityMix; the planning wash
    // for a planned record; faint without scenarios.
    const byId = (id: string) => world.floors.find((f) => f.feature.id === id)!;
    expect(planTint(p, byId("shop/cart/add"))).toEqual(cityMix(p.warn, p.ok, 0.5));
    expect(planTint(p, byId("shop/cart/remove"))).toEqual(cityMix(p.warn, p.ok, 1));
    expect(planTint(p, byId("shop/pay/card"))).toEqual(p.planWash);
    const bare = towers("tests", [feature("shop/cart/none", { scenarios: 0 })]);
    expect(planTint(p, bare.floors[0])).toEqual(p.faint);
    // In a count lens, the lens band.
    const fixes = towers(
      "fixes",
      F.map((f, i) => ({ ...f, fixCount: [2, 9, null, null][i] })),
    );
    expect(fixes.floors.map((f) => planTint(p, f))).toEqual([
      p.storeys[1],
      p.storeys[3],
      p.storeys[UNMEASURED_COLOUR],
      p.storeys[UNMEASURED_COLOUR],
    ]);
    // A drifted record's dot sits on its top storey only.
    const drifted = towers("tests", [
      feature("shop/cart/add", { scenarios: 3, proven: 1, drift: 2 }),
    ]);
    const dm = meshOf(drifted, () => [0, 0, 0]);
    const dots = new Set<number>();
    for (let i = 0; i < dm.length; i += CITY_STRIDE)
      if (dm[i + 9] >= 0 && dm[i + 21] === 1) dots.add(dm[i + 11]);
    expect([...dots]).toEqual([2]);
  });

  it("keeps each tower's colour at Areas, Capabilities and Records, and chooses a record nearer than Areas", async () => {
    const { log } = withGl();
    // Colours that tell the towers' rule from the buildings' one.
    themeTokens({
      "--t-intent-ok": "rgb(0, 200, 0)",
      "--t-intent-warn": "rgb(200, 0, 0)",
      "--t-intent-plan-wash": "rgb(40, 60, 220)",
      "--t-fg-faint": "rgb(128, 128, 128)",
    });
    let clock = 0;
    jest.spyOn(performance, "now").mockImplementation(() => (clock += 1000));
    const { props } = city({ mode: "towers", onMode: jest.fn() });
    size(canvasOf());
    await frame();
    const world = towers();
    // The mesh the renderer got is the towers', not the buildings'.
    const sent = log.filter(([key]) => key === "bufferData").at(0)![1][1] as Float32Array;
    const p = paletteOf((name) => getComputedStyle(canvasOf()).getPropertyValue(name));
    expect(sent).toEqual(meshOf(world, (f) => planTint(p, f)));
    // Every tower vertex wears the same colour as its tint and as its whole,
    // so "Areas" takes no median; the cart's two towers differ.
    const tints = new Set<string>();
    for (let i = 0; i < sent.length; i += CITY_STRIDE) {
      if (sent[i + 9] < 0) continue;
      expect([...sent.slice(i + 22, i + 25)]).toEqual([...sent.slice(i + 16, i + 19)]);
      if (sent[i + 8] === 0) tints.add([...sent.slice(i + 16, i + 19)].join());
    }
    expect(tints.size).toBe(2);
    const settle = async () => {
      for (let i = 0; i < 3; i += 1) await frame();
    };
    // From any level, a click on a tower chooses its record, at Areas its area.
    for (const [level, kind] of [
      ["Capabilities", "record"],
      ["Records", "record"],
      ["Areas", "area"],
    ]) {
      fireEvent.click(screen.getByRole("radio", { name: level }));
      await settle();
      const probe = JSON.parse(scene().getAttribute("data-probe")!);
      fireEvent.pointerDown(scene(), {
        pointerId: 1,
        button: 0,
        clientX: probe.x,
        clientY: probe.y,
      });
      fireEvent.pointerUp(scene(), { pointerId: 1, button: 0, clientX: probe.x, clientY: probe.y });
      await settle();
      // A record's path has three parts, an area's one.
      const chosen = scene().getAttribute("data-chosen")!;
      expect(chosen.split("/")).toHaveLength(kind === "record" ? 3 : 1);
      const selected = (props.onSelect as jest.Mock).mock.calls.map(([id]) => id);
      expect(selected).toEqual(kind === "record" ? [chosen] : []);
      (props.onSelect as jest.Mock).mockClear();
      fireEvent.keyDown(scene(), { key: "Escape" });
      await settle();
    }
  });

  it("shows the towers' legend: the share ramp, planned, no scenarios, drift nearer than Areas, and the height", async () => {
    withGl();
    let clock = 0;
    jest.spyOn(performance, "now").mockImplementation(() => (clock += 1000));
    city({ mode: "towers", onMode: jest.fn() });
    size(canvasOf());
    await frame();
    const legend = () => screen.getByTestId("city-legend");
    for (const level of ["Areas", "Capabilities", "Records"]) {
      fireEvent.click(screen.getByRole("radio", { name: level }));
      for (let i = 0; i < 3; i += 1) await frame();
      expect(legend()).toHaveAttribute("data-level", "towers");
      expect(legend()).toHaveTextContent("with a test 0 → 100%");
      expect(legend()).toHaveTextContent("planned");
      expect(legend()).toHaveTextContent("no scenarios");
      expect(legend()).toHaveTextContent("Height = scenarios");
      expect(legend().querySelector(".t-a-legend__ramp")).not.toBeNull();
      expect(legend().querySelector(".t-a-city3d__pane")).toBeNull();
      expect(!!legend().querySelector(".t-a-legend__drift")).toBe(level !== "Areas");
      // Nearer than "Areas" a tower carries the storeys' planned and retired
      // hatching; at "Areas" planned is the wash alone.
      const near = level !== "Areas";
      expect(!!legend().querySelector('.t-a-city3d__hatch[data-kind="planned"]')).toBe(near);
      expect(!!legend().querySelector('.t-a-city3d__hatch[data-kind="deprecated"]')).toBe(near);
      expect(!!legend().querySelector(".t-a-legend__plan--wash")).toBe(!near);
      expect(legend().textContent!.includes("deprecated")).toBe(near);
    }
  });

  it("draws and names no hatching in a count lens, in place of which the count colour stands", async () => {
    const { log } = withGl();
    let clock = 0;
    jest.spyOn(performance, "now").mockImplementation(() => (clock += 1000));
    const { rerender } = city({ mode: "towers", onMode: jest.fn(), lens: "deviations" });
    size(canvasOf());
    await frame();
    const last = () =>
      log.filter(([key, args]) => key === "uniform1f" && args[0] === "uCountLens").at(-1)![1][1];
    for (const level of ["Areas", "Capabilities", "Records"]) {
      fireEvent.click(screen.getByRole("radio", { name: level }));
      for (let i = 0; i < 3; i += 1) await frame();
      expect(last()).toBe(1);
      expect(screen.getByTestId("storey-legend").querySelector(".t-a-city3d__hatch")).toBeNull();
    }
    // The shader leaves the stripes and the dashes out while the lens is on.
    const source = log
      .filter(([key]) => key === "shaderSource")
      .map(([, args]) => String(args[1]))
      .join("\n");
    expect(source).toContain("bool lifecycleMarks() { return uCountLens < 0.5; }");
    expect(source).toContain("if (!lifecycleMarks()) {\n    } else if (surface >");
    expect(source.match(/lifecycleMarks\(\) && is\(surface, 4\.0\)\)/g)).toHaveLength(2);
    // With test coverage the marks are back, and the legend names them.
    rerender(
      <div data-motion="reduced">
        <City3D domains={D} features={F} selected={null} mode="towers" onMode={jest.fn()} />
      </div>,
    );
    for (let i = 0; i < 3; i += 1) await frame();
    expect(last()).toBe(0);
    expect(screen.getByTestId("city-legend").querySelector(".t-a-city3d__hatch")).not.toBeNull();
  });

  it.each(["buildings", "towers"] as const)(
    "keeps the fixed views of the level chips in %s mode",
    async (mode) => {
      withGl();
      let clock = 0;
      jest.spyOn(performance, "now").mockImplementation(() => (clock += 1000));
      city({ mode, onMode: jest.fn() });
      size(canvasOf());
      await frame();
      const settle = async () => {
        for (let i = 0; i < 3; i += 1) await frame();
      };
      const angles = () => ["level", "yaw", "pitch"].map((k) => scene().getAttribute("data-" + k));
      const deg = (r: number) => String(Math.round((r * 180) / Math.PI));
      for (const [level, name, pitch] of [
        ["far", "Areas", VIEW.pitch],
        ["mid", "Capabilities", VIEW.pitch],
        ["near", "Records", RECORDS_PITCH],
      ] as const) {
        fireEvent.click(screen.getByRole("button", { name: "Turn right" }));
        await settle();
        fireEvent.click(screen.getByRole("radio", { name }));
        await settle();
        expect(angles()).toEqual([level, deg(VIEW.yaw), deg(pitch)]);
      }
    },
  );

  it("offers no mode switch without a handler, and none without WebGL", async () => {
    const first = city({ mode: "towers", onMode: jest.fn() });
    // Without WebGL there is no city, so no switch, though a handler is given.
    expect(webglAvailable()).toBe(false);
    expect(screen.queryByTestId("city-mode")).toBeNull();
    first.unmount();
    withGl();
    city({ mode: "towers" });
    size(canvasOf());
    await frame();
    expect(screen.queryByTestId("city-mode")).toBeNull();
  });
});

/** Towers mode, the controls and the camera around them. ------------------------------------- */

function themeTokens(tokens: Record<string, string>) {
  const computed = window.getComputedStyle.bind(window);
  jest.spyOn(window, "getComputedStyle").mockImplementation((element, pseudo) => {
    const style = computed(element, pseudo);
    const value = style.getPropertyValue.bind(style);
    style.getPropertyValue = (name: string) => tokens[name] ?? value(name);
    return style;
  });
}

describe("the names' layer", () => {
  it("gives a new measure after the page's fonts arrive, so names are fitted again", () => {
    withGl();
    const layer = createNameLayer(document.createElement("canvas"))!;
    expect(layer).not.toBeNull();
    const before = layer.measure;
    expect(layer.measure).toBe(before);
    layer.reset();
    expect(layer.measure).not.toBe(before);
  });

  it("starts a record's lines with their ink flush at the block's start, an area's at its pen", () => {
    // A pen that measures each letter at 0.6 of its type size, as a mono
    // font, whose glyphs leave a side bearing before their ink: more before
    // a "c" than before an "A".
    const written: { text: string; x: number; px: number }[] = [];
    const px = (font: string) => parseFloat(/(\d+(\.\d+)?)px/.exec(font)![1]);
    const bearing = (text: string, size: number) => -(text.startsWith("c") ? 0.12 : 0.04) * size;
    const pen = {
      font: "",
      measureText(text: string) {
        const size = px(this.font);
        return { width: text.length * 0.6 * size, actualBoundingBoxLeft: bearing(text, size) };
      },
      fillText(text: string, x: number) {
        written.push({ text, x, px: px(this.font) });
      },
    };
    const fake = fakeGl();
    jest
      .spyOn(HTMLCanvasElement.prototype, "getContext")
      .mockImplementation((kind) => (kind === "2d" ? pen : fake.gl) as unknown as RenderingContext);
    const layer = createNameLayer(document.createElement("canvas"))!;
    const corners: [number, number, number][] = [
      [0, 0, 0],
      [0.1, 0, 0],
      [0.1, -0.1, 0],
      [0, -0.1, 0],
    ];
    const draw = (kind: "record" | "area", lines: string[]) => {
      written.length = 0;
      layer.reset();
      const block = names3d.blockOf(kind, lines, layer.measure);
      layer.draw([{ kind, lines, block, corners, colour: [1, 1, 1], halo: null }], 800, 400);
      // Where the block's start (drawing unit 0) lies in the atlas: the only
      // name in an atlas started over sits at its left, six pixels a unit.
      const start = -block.x0 * 6;
      return written.map(({ x, text, px: size }) => ({
        pen: x - start,
        ink: x - bearing(text, size) - start,
      }));
    };
    // A record's ink starts at the block's start on every line: the quad's
    // start, and so the foundation's corner, with nothing of it to the left.
    const record = draw("record", ["Apply a voucher", "code"]);
    expect(record).toHaveLength(2);
    for (const line of record) expect(line.ink).toBeCloseTo(0, 9);
    // An area's lines start with their pen at the block's start.
    const area = draw("area", ["Checkout and", "pay"]);
    for (const line of area) expect(line.pen).toBeCloseTo(0, 9);
  });
});

describe("Towers mode, around the towers", () => {
  const T = buildWorld(D, F, "tests", "towers");

  it("pins a capability on its tallest tower and zooms about towers or the ground, never the gaps", () => {
    const cart = T.buildings[0];
    const towers = cart.floors.map((fi) => T.floors[fi].tower!);
    const tallest = towers.reduce((a, b) => (b.top > a.top ? b : a));
    expect(roofOf(cart, T)).toEqual([
      (tallest.x0 + tallest.x1) / 2,
      tallest.top + 0.01,
      (tallest.z0 + tallest.z1) / 2,
    ]);
    // Buildings mode keeps the middle of its roof.
    expect(roofOf(W.buildings[0], W)).toEqual(roofOf(W.buildings[0]));
    // Straight down onto a point between two towers: the ground, not the
    // box around them.
    const [a, b] = towers;
    const gap: Vec3 =
      b.x0 > a.x1
        ? [(a.x1 + b.x0) / 2, 50, (a.z0 + a.z1) / 2]
        : [(a.x0 + a.x1) / 2, 50, (a.z1 + b.z0) / 2];
    const down = { origin: gap, dir: [0, -1, 0] as Vec3 };
    expect(anchorAt(T, down)![1]).toBeCloseTo(0, 5);
    // Onto a tower: its roof.
    const onto = { origin: [(a.x0 + a.x1) / 2, 50, (a.z0 + a.z1) / 2] as Vec3, dir: down.dir };
    expect(anchorAt(T, onto)![1]).toBeCloseTo(a.top, 5);
  });

  it("names the towers at Records, always the hovered and the chosen one, none from Areas, none in Buildings mode", async () => {
    const records = () => screen.queryAllByTestId(/^city-record-/);
    const { uniformMatrix4fv } = withGl();
    let clock = 0;
    jest.spyOn(performance, "now").mockImplementation(() => (clock += 1000));
    const { rerender, props } = city({ mode: "towers", onMode: jest.fn() });
    size(canvasOf());
    await frame();
    const at = async (name: string) => {
      fireEvent.click(screen.getByRole("radio", { name }));
      for (let i = 0; i < 3; i += 1) await frame();
    };
    await at("Areas");
    expect(records()).toHaveLength(0);
    await at("Records");
    const ids = () => records().map((n) => n.getAttribute("data-testid"));
    const fitted = ids();
    expect(fitted.length).toBeGreaterThan(0);
    // The tower under the pointer is named whether its name fits or not, and
    // the chosen one.
    const [hovered, chosen] = [T.floors[0], T.floors[2]];
    const t = hovered.tower!;
    const [x, y] = project(
      uniformMatrix4fv.mock.lastCall![2],
      [(t.x0 + t.x1) / 2, t.top - 0.01, (t.z0 + t.z1) / 2],
      800,
      400,
    )!;
    fireEvent.pointerMove(scene(), { pointerType: "mouse", clientX: x, clientY: y });
    await frame();
    expect(ids()).toContain(`city-record-${hovered.feature.id}`);
    rerender(
      <div data-motion="reduced">
        <City3D {...props} mode="towers" selected={chosen.feature.id} />
      </div>,
    );
    await frame();
    const named = records();
    expect(ids()).toEqual(
      expect.arrayContaining([
        `city-record-${hovered.feature.id}`,
        `city-record-${chosen.feature.id}`,
      ]),
    );
    // Without a title, each is named with the last segment of its id.
    for (const n of named) {
      const id = n.getAttribute("data-testid")!.replace("city-record-", "");
      expect(n).toHaveTextContent(id.split("/").pop()!);
      // A name only, as a capability's: no link, no focus; the tower is
      // what the pointer and Enter choose.
      expect(n).not.toHaveAttribute("tabindex");
      expect(n).not.toHaveAttribute("role");
      expect(n).toHaveClass("t-a-city__record");
    }
    // Buildings mode at the same level names no record.
    rerender(
      <div data-motion="reduced">
        <City3D {...props} mode="buildings" />
      </div>,
    );
    for (let i = 0; i < 3; i += 1) await frame();
    expect(records()).toHaveLength(0);
    expect(screen.queryAllByTestId(/^city-cap-/).length).toBeGreaterThan(0);
  });

  it("asks for every fitted record's name at Records, and only readable ones at Capabilities", async () => {
    // Which names `namesOnScreen` then draws is its own test; here, that the
    // city asks for the right ones at each level.
    const asked = jest.spyOn(names3d, "namesOnScreen");
    const everyFitted = () => asked.mock.lastCall![5].everyFitted;
    withGl();
    let clock = 0;
    jest.spyOn(performance, "now").mockImplementation(() => (clock += 1000));
    city({ mode: "towers", onMode: jest.fn() });
    size(canvasOf());
    await frame();
    const at = async (name: string) => {
      fireEvent.click(screen.getByRole("radio", { name }));
      for (let i = 0; i < 3; i += 1) await frame();
    };
    await at("Records");
    expect(everyFitted()).toBe(true);
    expect(screen.queryAllByTestId(/^city-record-/).length).toBeGreaterThan(0);
    await at("Capabilities");
    expect(everyFitted()).toBe(false);
    await at("Areas");
    expect(everyFitted()).toBe(false);
  });

  it("goes to a tower's own place when its record is chosen", () => {
    const f = T.floors[1];
    const t = f.tower!;
    const v = viewOfPlace(T, { kind: "floor", index: f.index }, 1000);
    expect(v.tx).toBeCloseTo((t.x0 + t.x1) / 2);
    expect(v.tz).toBeCloseTo((t.z0 + t.z1) / 2);
    expect(v.ty).toBeCloseTo(t.top * 0.45);
    // Not the middle of the capability's building.
    const b = T.buildings[f.building];
    expect([v.tx, v.tz]).not.toEqual([b.cx, b.cz]);
  });

  it("chooses with Enter the record of the tower nearest the middle, as a click does", async () => {
    withGl();
    let clock = 0;
    jest.spyOn(performance, "now").mockImplementation(() => (clock += 1000));
    const { props } = city({ mode: "towers", onMode: jest.fn() });
    size(canvasOf());
    await frame();
    fireEvent.click(screen.getByRole("radio", { name: "Capabilities" }));
    for (let i = 0; i < 3; i += 1) await frame();
    const middle = placeAtCentre(T, { ...homeCamera(80), dist: 80 }, 1000);
    expect(middle?.kind).toBe("floor");
    fireEvent.keyDown(scene(), { key: "Enter" });
    await frame();
    expect(props.onSelect).toHaveBeenCalledTimes(1);
    const id = (props.onSelect as jest.Mock).mock.calls[0][0] as string;
    expect(id.split("/")).toHaveLength(3);
    // Buildings mode still chooses the capability.
    expect(placeAtCentre(W, { ...homeCamera(80), dist: 80 }, 1000)?.kind).toBe("building");
  });

  it("lights only the tower under the pointer, and washes an area only in a count lens", async () => {
    const { log } = withGl();
    city({ mode: "towers", onMode: jest.fn() });
    size(canvasOf());
    await frame();
    fireEvent.click(screen.getByRole("radio", { name: "Capabilities" }));
    for (let i = 0; i < 3; i += 1) await frame();
    const probe = JSON.parse(scene().getAttribute("data-probe")!);
    fireEvent.pointerMove(scene(), { pointerType: "mouse", clientX: probe.x, clientY: probe.y });
    await frame();
    const last = (name: string) =>
      log.filter(([key, args]) => key === "uniform1f" && args[0] === name).at(-1)![1][1];
    expect(last("uTowers")).toBe(1);
    expect(last("uHoverFloor")).toBe(T.floors.find((f) => f.feature.id === probe.path)!.index);
    expect(last("uCountLens")).toBe(0);
    const source = log
      .filter(([key]) => key === "shaderSource")
      .map(([, args]) => String(args[1]))
      .join("\n");
    expect(source).toContain(
      "? same(vPlace.y, uHoverFloor) && ofStorey(uHoverStorey)\n    : same(vPlace.x, uHover);",
    );
    expect(source).toContain(
      "bool inChosenBuilding() { return uTowers < 0.5 && same(vPlace.x, uBuilding); }",
    );
    expect(source).toContain("if (uCountLens > 0.5 && same(vPlace.z, uDistrict))");
    expect(source).not.toContain("vLook.z < -0.5 && same(vPlace.z, uDistrict)");
  });

  it("keeps the camera, the level, the wiring and the width when the mode changes", async () => {
    withGl();
    let clock = 0;
    jest.spyOn(performance, "now").mockImplementation(() => (clock += 1000));
    function Page() {
      const [mode, setMode] = useState<"buildings" | "towers">("buildings");
      return (
        <ProductPage
          domains={D}
          features={F}
          view="city"
          width="wide"
          onWidth={() => {}}
          cityMode={mode}
          onCityMode={setMode}
        />
      );
    }
    renderEnglish(<Page />);
    size(canvasOf());
    await frame();
    fireEvent.click(screen.getByRole("radio", { name: "Records" }));
    fireEvent.click(screen.getByRole("button", { name: "Turn right" }));
    fireEvent.click(screen.getByRole("button", { name: "Wiring" }));
    for (let i = 0; i < 3; i += 1) await frame();
    const state = () => [
      ...["level", "yaw", "pitch", "zoom"].map((k) => scene().getAttribute("data-" + k)),
      screen.getByRole("button", { name: "Wiring" }).getAttribute("aria-pressed"),
      screen.getByTestId("product").getAttribute("data-width"),
    ];
    const before = state();
    expect(before[4]).toBe("true");
    fireEvent.click(screen.getByRole("radio", { name: "Towers" }));
    for (let i = 0; i < 3; i += 1) await frame();
    expect(screen.getByRole("radio", { name: "Towers" })).toHaveAttribute("aria-checked", "true");
    expect(state()).toEqual(before);
  });

  it("describes each mode to a screen reader, not only on hover", async () => {
    withGl();
    city({ mode: "buildings", onMode: jest.fn() });
    size(canvasOf());
    await frame();
    for (const [name, text] of [
      ["Buildings", "One building per capability, a storey per record, a window per scenario"],
      ["Towers", "One tower per record, a storey per scenario"],
    ]) {
      const radio = screen.getByRole("radio", { name });
      expect(radio).toHaveAccessibleDescription(text);
    }
  });

  it("keeps pins off the mode switch, and off the levels where they sit below it", () => {
    const w = 800;
    const h = 400;
    const modeBox = { x0: 0, x1: 220, y0: 0, y1: 64 };
    const levelsBox = { x0: w - 340, x1: w, y0: 0, y1: 106 };
    const inside = (b: { x0: number; x1: number; y0: number; y1: number }, x: number, y: number) =>
      x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1;
    let seen = 0;
    for (let tx = -12; tx <= 12; tx += 1)
      for (let tz = -12; tz <= 12; tz += 1) {
        const c = { ...homeCamera(60), dist: 12, tx, tz };
        const free = pinsOf(T, c, 1000, w, h, -1);
        if (free.some((p) => inside(modeBox, p.x, p.y) || inside(levelsBox, p.x, p.y))) seen += 1;
        for (const p of pinsOf(T, c, 1000, w, h, -1, { mode: true, stacked: true })) {
          expect(inside(modeBox, p.x, p.y)).toBe(false);
          expect(inside(levelsBox, p.x, p.y)).toBe(false);
        }
      }
    // The precondition: without the layout some pin would stand there.
    expect(seen).toBeGreaterThan(0);
  });
});

/** Zooming about the pointer, in both modes. -------------------------------------------------- */

describe("Zoom about the pointer", () => {
  const T = buildWorld(D, F, "tests", "towers");
  const W2 = buildWorld(D, F, "tests");
  const PX = { w: 1200, h: 900 };
  const aspect = PX.w / PX.h;
  const toN = (x: number, y: number) => [(2 * x) / PX.w - 1, 1 - (2 * y) / PX.h] as const;
  const onScreen = (c: Camera, p: Vec3) => project(viewProjection(c, aspect), p, PX.w, PX.h)!;
  const tallest = (w: World) =>
    w.floors.map((f) => floorBox(w, f.index)).reduce((a, b) => (b[1][1] > a[1][1] ? b : a));

  it("lets the camera come near enough in Towers mode that one storey takes an eighth of the view", () => {
    const storeyPx = (dist: number) => (TOWER_STOREY * PX.h) / (2 * dist * Math.tan(VIEW.half));
    const target = PX.h * TOWER_STOREY_SHARE;
    expect(storeyPx(nearestDist(T))).toBeGreaterThanOrEqual(target - 1e-6);
    // The buildings' nearest would not do for a tower's storey.
    expect(storeyPx(VIEW.minDist)).toBeLessThan(target);
    expect(nearestDist(W2)).toBe(VIEW.minDist);
    // The wheel gets there, about the middle of a tower, and no nearer.
    const [lo, hi] = tallest(T);
    const mid: Vec3 = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2];
    let c: Camera = { ...homeCamera(80), tx: mid[0], ty: mid[1], tz: mid[2], dist: 30 };
    for (let i = 0; i < 40; i += 1) c = zoomAt(c, 1.25, 0, 0, aspect, T);
    expect(c.dist).toBeCloseTo(nearestDist(T), 6);
    let b: Camera = { ...homeCamera(80), dist: 30 };
    for (let i = 0; i < 40; i += 1) b = zoomAt(b, 1.25, 0, 0, aspect, W2);
    expect(b.dist).toBeCloseTo(VIEW.minDist, 6);
  });

  it("never takes the eye into a tower, zooming towards a target behind it", () => {
    const [lo, hi] = tallest(T);
    const inside = (c: Camera) =>
      T.floors.some((f) => {
        const [a, b] = floorBox(T, f.index);
        const e = eyeOf(c);
        return [0, 1, 2].every((i) => e[i] > a[i] - VIEW.near && e[i] < b[i] + VIEW.near);
      });
    // Behind the tower as the camera sees it, at a level tilt.
    const base: Camera = { ...homeCamera(80), pitch: VIEW.minPitch, dist: 30 };
    const { back } = axesOf(base);
    const centre: Vec3 = [(lo[0] + hi[0]) / 2, hi[1] / 2, (lo[2] + hi[2]) / 2];
    let c: Camera = {
      ...base,
      tx: centre[0] - back[0] * 5,
      ty: centre[1],
      tz: centre[2] - back[2] * 5,
    };
    let crossed = false;
    for (let i = 0; i < 60; i += 1) {
      const next = zoomTo(c, c.dist / 1.1, T);
      expect(inside(next)).toBe(false);
      if (next === c) crossed = true;
      c = next;
    }
    // The tower stopped it short of the nearest distance.
    expect(crossed).toBe(true);
    expect(c.dist).toBeGreaterThan(nearestDist(T));
  });

  it("keeps the storey under the pointer under it at the nearest zoom", () => {
    const [lo, hi] = tallest(T);
    const c0: Camera = {
      ...homeCamera(80),
      tx: (lo[0] + hi[0]) / 2,
      ty: hi[1] / 2,
      tz: (lo[2] + hi[2]) / 2,
      dist: nearestDist(T) * 3,
    };
    // A point on the tower's side, a little off the middle of the view.
    const side: Vec3 = [hi[0], hi[1] * 0.6, (lo[2] + hi[2]) / 2];
    const [x, y] = onScreen(c0, side);
    const [nx, ny] = toN(x, y);
    const anchor = zoomFocus(c0, nx, ny, aspect, T).anchor;
    let c = c0;
    for (let i = 0; i < 12; i += 1) {
      c = zoomAt(c, 1.2, nx, ny, aspect, T, anchor);
      const [ax, ay] = onScreen(c, anchor);
      expect(Math.hypot(ax - x, ay - y)).toBeLessThan(0.5);
    }
    expect(c.dist).toBeCloseTo(nearestDist(T), 6);
  });

  /** Six wheel steps in, then six out, as one gesture each: the target and
   * the eye keep their direction, and the anchor stays under the pointer. */
  function gesture(world: World, c0: Camera, x: number, y: number, held = true) {
    const [nx, ny] = toN(x, y);
    let last: WheelGesture | null = null;
    let c = c0;
    let now = 0;
    const run = (factor: number) => {
      const steps: Vec3[] = [];
      const eyes: Vec3[] = [];
      let first: Vec3 | null = null;
      last = null;
      for (let i = 0; i < 6; i += 1) {
        now += 40;
        const step = wheelZoom(c, factor, { x, y, nx, ny, aspect, now }, world, last);
        last = step.gesture;
        // The point the gesture began on stays under the pointer, or, with
        // nothing near under it, under the middle of the view across.
        first ??= step.gesture.anchor;
        const anchor = first;
        const across = ((step.gesture.nx + 1) / 2) * PX.w;
        const next = step.camera;
        steps.push([next.tx - c.tx, next.ty - c.ty, next.tz - c.tz]);
        const [e0, e1] = [eyeOf(c), eyeOf(next)];
        eyes.push([e1[0] - e0[0], e1[1] - e0[1], e1[2] - e0[2]]);
        c = next;
        const [ax, ay] = onScreen(c, anchor);
        // Unless the target would have to rise above the city to hold it.
        expect(held ? Math.hypot(ax - across, ay - y) : 0).toBeLessThan(2);
        expect(c.ty).toBeLessThanOrEqual(world.height + 1e-9);
      }
      for (const moves of [steps, eyes])
        for (let i = 1; i < moves.length; i += 1) {
          const [a, b] = [moves[i - 1], moves[i]];
          // One way: no step turns back (to rounding).
          expect(a[0] * b[0] + a[1] * b[1] + a[2] * b[2]).toBeGreaterThanOrEqual(-1e-9);
        }
      return { steps, anchor: last!.anchor };
    };
    const inward = run(1.25);
    const outward = run(0.8);
    return { inward, outward, end: c };
  }

  it.each([
    ["Towers", T],
    ["Buildings", W2],
  ] as const)(
    "zooms steadily beside the tallest %s at the flattest tilt, into empty air",
    (_, world) => {
      const [lo, hi] = tallest(world);
      const c0: Camera = {
        ...homeCamera(80),
        tx: (lo[0] + hi[0]) / 2,
        ty: 0,
        tz: (lo[2] + hi[2]) / 2,
        pitch: VIEW.minPitch,
        dist: 40,
      };
      const [x0, y0] = onScreen(c0, [hi[0], hi[1] / 2, hi[2]]);
      const x = x0 + 80;
      const y = y0;
      // Precondition: the ray there meets no tower and no building.
      const ray = rayAt(c0, ...toN(x, y), aspect);
      const boxes = world.floors.map((f) => floorBox(world, f.index));
      expect(boxes.every(([a, b]) => hitBox(ray, a, b) === null)).toBe(true);
      const { inward } = gesture(world, c0, x, y);
      // Inwards the target moves, and towards the anchor in front.
      const d = inward.steps[0];
      expect(Math.hypot(...d)).toBeGreaterThan(0);
      expect(Math.hypot(...d)).toBeLessThan(c0.dist);
    },
  );

  it("zooms steadily at a level tilt with the pointer above the horizon", () => {
    const c0: Camera = { ...homeCamera(80), ty: 2, pitch: 0, dist: 40 };
    const x = PX.w * 0.7;
    const y = PX.h * 0.15;
    const ray = rayAt(c0, ...toN(x, y), aspect);
    expect(ray.dir[1]).toBeGreaterThan(0);
    // The point at the target's depth lies above the city's top: the anchor
    // is held at that top, and the target never rises above it.
    const { inward } = gesture(T, c0, x, y, false);
    expect(inward.anchor[1]).toBeCloseTo(T.height, 6);
    // Just below the horizon the ground lies far beyond the city: no anchor
    // there either, but the point at the target's depth.
    const low = PX.h * 0.5 + 3;
    const ground = groundAt(rayAt(c0, ...toN(x, low), aspect))!;
    expect(Math.hypot(ground[0] - c0.tx, ground[2] - c0.tz)).toBeGreaterThan(c0.dist * 4);
    const below = gesture(T, c0, x, low);
    const a = below.inward.anchor;
    expect(Math.hypot(a[0] - c0.tx, a[1] - c0.ty, a[2] - c0.tz)).toBeLessThan(c0.dist);
  });

  it("holds one anchor through a gesture over a tower's edge, where the hit flickers", () => {
    const [lo, hi] = tallest(T);
    const c0: Camera = {
      ...homeCamera(80),
      tx: (lo[0] + hi[0]) / 2,
      ty: 0,
      tz: (lo[2] + hi[2]) / 2,
      pitch: VIEW.minPitch,
      dist: 40,
    };
    // The tower's silhouette edge at half its height.
    const corners = [lo[0], hi[0]].flatMap((cx) =>
      [lo[2], hi[2]].map((cz) => onScreen(c0, [cx, hi[1] / 2, cz])),
    );
    const edge = corners.reduce((a, b) => (b[0] > a[0] ? b : a));
    const { inward } = gesture(T, c0, edge[0], edge[1]);
    expect(Math.hypot(...inward.anchor)).toBeGreaterThan(0);
    // The gesture's anchor is the first step's, whatever the later hits say.
    let n = 0;
    const other = { anchor: [0, 0, 0] as Vec3, nx: 0, x: 0, y: 0, at: 0 };
    const fresh = () => {
      n += 1;
      return other;
    };
    const held = { anchor: [1, 2, 3] as Vec3, nx: 0.4, x: 10, y: 10, at: 0 };
    expect(wheelAnchor(held, 12, 11, WHEEL_GESTURE.ms, fresh)).toBe(held);
    expect(wheelAnchor(held, 10, 10, WHEEL_GESTURE.ms + 1, fresh)).toBe(other);
    expect(wheelAnchor(held, 20, 10, 10, fresh)).toBe(other);
    expect(n).toBe(2);
    // A wheel step inside the gesture zooms about the gesture's anchor, a
    // step after it about what is under the pointer now.
    const c1 = { ...c0, dist: 30 };
    const [nx, ny] = toN(edge[0], edge[1]);
    const at = { x: edge[0], y: edge[1], nx, ny, aspect };
    const gone: Vec3 = [hi[0] + 3, 1, hi[2] + 3];
    const last = { anchor: gone, nx, x: edge[0], y: edge[1], at: 1000 };
    const inside = wheelZoom(c1, 1.25, { ...at, now: 1100 }, T, last);
    expect(inside.gesture.anchor).toBe(gone);
    expect(inside.camera).toEqual(zoomAt(c1, 1.25, nx, ny, aspect, T, gone));
    const after = wheelZoom(c1, 1.25, { ...at, now: 1000 + WHEEL_GESTURE.ms + 1 }, T, last);
    expect(after.gesture.anchor).toEqual(zoomFocus(c1, nx, ny, aspect, T).anchor);
  });
});

/** Towers mode: a storey is a scenario. ---------------------------------------------------------- */

describe("Towers mode, storeys as scenarios", () => {
  // Every record names its scenarios; the cart's first four in a known order.
  const FS = F.map((f) => ({
    ...f,
    scenarioIds: Array.from(
      { length: f.scenarios },
      (_, i) => `${f.slug}-${["a", "b", "c", "d"][i]}`,
    ),
  }));
  const bare = feature("shop/cart/empty", { scenarios: 0 });
  const TS = buildWorld(D, [...FS, bare], "tests", "towers");
  const byId = (id: string) => TS.floors.find((f) => f.feature.id === id)!;

  it("maps a tower's storeys to the record's scenarios bottom to top, and a record without scenarios to none", () => {
    const add = byId("shop/cart/add");
    const mid = (k: number) => PLAN_FLOOR + (k + 0.5) * TOWER_STOREY;
    expect([0, 1, 2, 3].map((k) => scenarioAt(add, storeyAt(add, mid(k))))).toEqual([
      "add-a",
      "add-b",
      "add-c",
      "add-d",
    ]);
    // A storey's top belongs to it; the roof to the top storey.
    expect(storeyAt(add, PLAN_FLOOR + TOWER_STOREY - 1e-9)).toBe(0);
    expect(storeyAt(add, add.tower!.top)).toBe(3);
    // The one storey of a record without scenarios is no scenario.
    expect(storeyAt(byId("shop/cart/empty"), mid(0))).toBeUndefined();
    expect(scenarioAt(byId("shop/cart/empty"), undefined)).toBeNull();
    expect(pathOf(TS, { kind: "floor", index: add.index, storey: 2 })).toBe(
      "shop/cart/add · add-c",
    );
    // Only "Records" chooses the scenario; nearer than "Areas" the record.
    const storey = { kind: "floor" as const, index: add.index, storey: 2 };
    expect(chosenAt(storey, "near")).toEqual(storey);
    expect(chosenAt(storey, "mid")).toEqual({ kind: "floor", index: add.index });
  });

  async function atLevel(level: string, extra: Partial<Parameters<typeof City3D>[0]> = {}) {
    const gl = withGl();
    let clock = 0;
    jest.spyOn(performance, "now").mockImplementation(() => (clock += 1000));
    const rendered = city({ mode: "towers", onMode: jest.fn(), features: [...FS, bare], ...extra });
    size(canvasOf());
    await frame();
    fireEvent.click(screen.getByRole("radio", { name: level }));
    for (let i = 0; i < 3; i += 1) await frame();
    const probe = JSON.parse(scene().getAttribute("data-probe")!) as {
      path: string;
      storeys: { storey: number; x: number; y: number; visible: boolean }[];
    };
    return { ...rendered, ...gl, probe };
  }
  const click = (x: number, y: number) => {
    fireEvent.pointerDown(scene(), { pointerId: 1, button: 0, clientX: x, clientY: y });
    fireEvent.pointerUp(scene(), { pointerId: 1, button: 0, clientX: x, clientY: y });
  };

  it("chooses the scenario of the storey clicked at Records, and the tower's record at Capabilities", async () => {
    const { probe, props } = await atLevel("Records");
    const f = TS.floors.find((x) => x.feature.id === probe.path)!;
    const seen = probe.storeys.filter((x) => x.visible);
    expect(seen.length).toBeGreaterThan(1);
    for (const spot of seen) {
      // From the level's fixed view each time: a choice brings its storey near.
      fireEvent.keyDown(scene(), { key: "Escape" });
      fireEvent.click(screen.getByRole("radio", { name: "Records" }));
      for (let i = 0; i < 3; i += 1) await frame();
      (props.onSelect as jest.Mock).mockClear();
      click(spot.x, spot.y);
      await frame();
      expect(props.onSelect).toHaveBeenLastCalledWith(
        f.feature.id,
        f.feature.scenarioIds![spot.storey],
      );
      // A screen reader hears the record and the scenario.
      const said = `${f.feature.id} · ${f.feature.scenarioIds![spot.storey]}`;
      expect(screen.getByText(said, { selector: "[aria-live]" })).toBeInTheDocument();
    }
    // At "Capabilities" the same storey chooses the record.
    fireEvent.keyDown(scene(), { key: "Escape" });
    fireEvent.click(screen.getByRole("radio", { name: "Capabilities" }));
    for (let i = 0; i < 3; i += 1) await frame();
    const mid = JSON.parse(scene().getAttribute("data-probe")!);
    const spot = mid.storeys.find((x: { visible: boolean }) => x.visible);
    // The overlay still names the storey's scenario there…
    fireEvent.pointerMove(scene(), { pointerType: "mouse", clientX: spot.x, clientY: spot.y });
    await frame();
    const tower = TS.floors.find((x) => x.feature.id === mid.path)!;
    expect(screen.getByTestId("city-tip-scenario")).toHaveTextContent(
      tower.feature.scenarioIds![spot.storey],
    );
    // …while a click chooses the record.
    (props.onSelect as jest.Mock).mockClear();
    click(spot.x, spot.y);
    await frame();
    expect(props.onSelect).toHaveBeenLastCalledWith(mid.path);
  });

  it("chooses with Enter at Records what a click in the middle of the view chooses", async () => {
    // Looking at each storey of a tower: Enter and a click in the middle agree.
    const add = byId("shop/cart/add");
    for (let k = 0; k < 4; k += 1) {
      const c: Camera = {
        ...homeCamera(80),
        ...viewOfPlace(TS, { kind: "floor", index: add.index, storey: k }, 80),
      };
      expect(levelOf(c.dist, 1000)).toBe("near");
      const byClick = chosenAt(pick(TS, c, 1000, 0, 0, 2)!, "near");
      expect(byClick).toEqual({ kind: "floor", index: add.index, storey: k });
      expect(placeAtCentre(TS, c, 1000)).toEqual(byClick);
    }
    // In the city: a storey chosen by a click comes to the middle, and Enter
    // there chooses the same scenario again.
    const { probe, props } = await atLevel("Records");
    const spot = probe.storeys.find((x) => x.visible)!;
    click(spot.x, spot.y);
    for (let i = 0; i < 3; i += 1) await frame();
    const byClick = (props.onSelect as jest.Mock).mock.calls.at(-1);
    expect(byClick).toHaveLength(2);
    fireEvent.keyDown(scene(), { key: "Escape" });
    await frame();
    (props.onSelect as jest.Mock).mockClear();
    fireEvent.keyDown(scene(), { key: "Enter" });
    await frame();
    expect((props.onSelect as jest.Mock).mock.calls.at(-1)).toEqual(byClick);
  });

  it("names the storey's scenario under its record in the overlay, with the scenario's own state", async () => {
    const { probe } = await atLevel("Records", { features: [...FS, bare] });
    const f = TS.floors.find((x) => x.feature.id === probe.path)!;
    const states = windowsOf(f.feature);
    for (const spot of probe.storeys.filter((x) => x.visible)) {
      fireEvent.pointerMove(scene(), { pointerType: "mouse", clientX: spot.x, clientY: spot.y });
      await frame();
      const tip = screen.getByTestId("city-tip");
      expect(tip).toHaveTextContent(f.feature.id);
      expect(screen.getByTestId("city-tip-scenario")).toHaveTextContent(
        f.feature.scenarioIds![spot.storey],
      );
      // Its own state, not the record's windows.
      const shown = [...tip.querySelectorAll("[data-state]")].map((x) =>
        x.getAttribute("data-state"),
      );
      expect(shown).toEqual([states[spot.storey]]);
      fireEvent.pointerMove(scene(), { pointerType: "mouse", clientX: 2, clientY: 2 });
      await frame();
    }
    // A few pixels across the line between two storeys name the next one.
    const [a, b] = probe.storeys.filter((x) => x.visible);
    const at = (k: number) => ({
      x: a.x + (b.x - a.x) * k,
      y: a.y + (b.y - a.y) * k,
    });
    for (const [k, storey] of [
      [0.35, a.storey],
      [0.65, b.storey],
    ] as const) {
      const p = at(k);
      fireEvent.pointerMove(scene(), { pointerType: "mouse", clientX: p.x, clientY: p.y });
      await frame();
      expect(screen.getByTestId("city-tip-scenario")).toHaveTextContent(
        f.feature.scenarioIds![storey],
      );
    }
    expect(Math.hypot(b.x - a.x, b.y - a.y) * 0.3).toBeLessThan(8);
  });

  it("lights only the storey under the pointer at Records and marks only the chosen scenario's storey", async () => {
    const { probe, log } = await atLevel("Records", {
      selected: "shop/cart/add",
      selectedScenario: "add-c",
    });
    const last = (name: string) =>
      log.filter(([key, args]) => key === "uniform1f" && args[0] === name).at(-1)![1][1];
    expect(last("uFloor")).toBe(byId("shop/cart/add").index);
    expect(last("uStorey")).toBe(2);
    const spot = probe.storeys.find((x) => x.visible)!;
    fireEvent.pointerMove(scene(), { pointerType: "mouse", clientX: spot.x, clientY: spot.y });
    await frame();
    expect(last("uHoverStorey")).toBe(spot.storey);
    // At "Capabilities" the whole tower lights.
    fireEvent.click(screen.getByRole("radio", { name: "Capabilities" }));
    for (let i = 0; i < 3; i += 1) await frame();
    fireEvent.pointerMove(scene(), { pointerType: "mouse", clientX: spot.x, clientY: spot.y });
    await frame();
    expect(last("uHoverStorey")).toBe(-1);
    const source = log
      .filter(([key]) => key === "shaderSource")
      .map(([, args]) => String(args[1]))
      .join("\n");
    expect(source).toContain(
      "bool ofStorey(float storey) { return storey < -0.5 || abs(storeyHere() - storey) < 0.5; }",
    );
  });
});

describe("the selection beside the city, for a scenario", () => {
  const add = feature("shop/cart/add", {
    scenarios: 3,
    proven: 1,
    summary: "Adds an item to the cart.",
    scenarioIds: ["adds-one", "waits-for-stock", "keeps-the-price"],
  });
  const scenarios: Record<string, RecordScenario> = {
    "adds-one": {
      id: "adds-one",
      steps: [
        { kw: "given", text: "an empty cart" },
        { kw: "when", text: "the reader adds an item" },
        { kw: "then", text: "the cart holds one item" },
      ],
      proven: true,
      tests: [{ kind: "Unit", file: "cart.spec.ts", name: "adds one" }],
    },
    "waits-for-stock": {
      id: "waits-for-stock",
      steps: [{ kw: "then", text: "the item waits for stock" }],
      proven: false,
      tests: [],
      unbacked: { reason: "the stock feed is not wired", unblockedBy: "stock-feed" },
    },
    "keeps-the-price": {
      id: "keeps-the-price",
      steps: [{ kw: "then", text: "the price stays as shown" }],
      proven: false,
      tests: [],
    },
  };
  const page = (scenario: string, extra: Partial<ProductPageProps> = {}) => {
    withGl();
    const onSelect = jest.fn();
    const onOpenRecord = jest.fn();
    renderEnglish(
      <ProductPage
        domains={D}
        features={[add]}
        view="city"
        cityMode="towers"
        selected="shop/cart/add"
        selectedScenario={scenario}
        scenarioOf={(record, id) => (record === add.id ? (scenarios[id] ?? null) : null)}
        onSelect={onSelect}
        onOpenRecord={onOpenRecord}
        {...extra}
      />,
    );
    return { onSelect, onOpenRecord, panel: () => screen.getByTestId("selection-scenario") };
  };

  it.each([
    ["adds-one", "the cart holds one item", "with a test", "cart.spec.ts"],
    ["waits-for-stock", "the item waits for stock", "unbacked", "the stock feed is not wired"],
    ["keeps-the-price", "the price stays as shown", "open", null],
  ])(
    "shows the scenario %s with its statement, its state and its record",
    (id, statement, state, extra) => {
      const { panel, onSelect, onOpenRecord } = page(id);
      const p = panel();
      expect(within(p).getByTestId(`scenario-${id}`)).toHaveTextContent(statement);
      expect(within(p).getByText(state, { exact: true })).toBeInTheDocument();
      expect(p).toHaveTextContent(extra ?? statement);
      // Only the unbacked one says what data is missing and what will back it.
      const missing = within(p).queryByTestId("scenario-unbacked")?.textContent ?? "";
      expect(missing.includes("stock-feed")).toBe(id === "waits-for-stock");
      expect(missing === "").toBe(id !== "waits-for-stock");
      // The record: its id opens it, and the way back chooses it again.
      fireEvent.click(within(p).getByTestId("selection-scenario-record"));
      expect(onOpenRecord).toHaveBeenCalledWith("shop/cart/add");
      expect(p).toHaveTextContent("Adds an item to the cart.");
      fireEvent.click(within(p).getByRole("button", { name: "Back to record" }));
      expect(onSelect).toHaveBeenCalledWith("shop/cart/add");
      expect(screen.queryByTestId("selection")).toBeNull();
    },
  );

  it("shows the record, not the scenario, in Buildings mode or without the scenario", () => {
    page("adds-one", { cityMode: "buildings" });
    expect(screen.queryByTestId("selection-scenario")).toBeNull();
    expect(screen.getByTestId("selection")).toBeInTheDocument();
  });
});
