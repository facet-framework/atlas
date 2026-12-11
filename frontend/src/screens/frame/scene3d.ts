/** The product city in three dimensions, as pure data and math: no DOM, no
 * WebGL. An area is a district on a plate, a capability is one building on
 * its block, every record of the capability is one storey of that building,
 * and every scenario of the record is one window of its storey, coloured by
 * the scenario's state.
 *
 * The plates and blocks lie where the flat plan lays them (`layoutCity`),
 * only larger by `PLAN_SCALE`, and each building stands in the middle of its
 * block. The buildings are the same at every zoom: from the home view the
 * camera looks at the city almost without perspective, from the plan's angle,
 * in the plan's colours and lines; zooming in only turns the view into
 * perspective and brings out the storeys' seams and windows (`flatOf`). */

import { layoutCity, RECORD_STEP } from "./city";
import { cityFacade, cityMix, cityTone, oklchOf, rgbOf, testedShare } from "./cityColour";
import {
  STOREY_COLOURS,
  UNMEASURED_COLOUR,
  countColour,
  storeyColour,
  storeyCount,
  type StoreyLens,
} from "./storeyLens";
import type { DomainView, FeatureView, ScenarioState } from "./model";
import type { CityMode } from "./cityMode";

export type Vec3 = [number, number, number];

export type District3D = {
  index: number;
  id: string;
  title: string;
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  /** Indices into `World.buildings`. */
  buildings: number[];
  records: number;
  scenarios: number;
  proven: number;
  /** Height of the district's tallest building. */
  height: number;
};

export type Building3D = {
  index: number;
  /** `<domain>/<capability>`. */
  key: string;
  domain: string;
  capability: string;
  title: string;
  district: number;
  cx: number;
  cz: number;
  /** Its footprint, in the middle of its block. */
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  /** Height of its roof: one storey per record on the block. */
  top: number;
  /** The capability's block in the plan, around the building. */
  lot: Rect3D;
  /** Indices into `World.floors`, from the ground up. */
  floors: number[];
  scenarios: number;
  proven: number;
};

/** What a floor is built of: a running record, a planned one, a retired one. */
export type FloorKind = "active" | "planned" | "deprecated";

export type Floor3D = {
  index: number;
  feature: FeatureView;
  building: number;
  district: number;
  /** Its storey in the building, from the ground up. */
  level: number;
  kind: FloorKind;
  /** One state per scenario, in the record's order: the storey's windows. */
  windows: ScenarioState[];
  /** Per window, in the same order: its scenario carries an image or a video. */
  media: boolean[];
  lensColour: number | null;
  /** In Towers mode, the record's own tower on its capability's block: its
   * footprint, the height of its roof, and the side of its square cell of
   * the block, which the tower stands in the middle of. */
  tower?: Rect3D & { top: number; cell: number };
};

/** A rectangle on the ground. */
export type Rect3D = { x0: number; z0: number; x1: number; z1: number };

/** The order windows are drawn in along a storey, left to right. */
export const WINDOW_ORDER: readonly ScenarioState[] = ["proven", "unbacked", "open"];

/** The windows of a record's storey: one per scenario, in the record's order.
 * The per-scenario states win; without them the counts say how many are
 * proven, and the rest are open. */

export function windowsOf(f: FeatureView): ScenarioState[] {
  if (f.scenarioStates && f.scenarioStates.length === f.scenarios) return [...f.scenarioStates];
  if (f.mosaic && f.mosaic.length === f.scenarios)
    return f.mosaic.map((p) => (p ? "proven" : "open"));
  const proven = Math.max(0, Math.min(f.proven, f.scenarios));
  return Array.from({ length: f.scenarios }, (_, i) => (i < proven ? "proven" : "open"));
}

/** Per window of a record's storey, in the order of `windowsOf`: whether its
 * scenario carries media. All false when the scenarios are known only by count. */
export function mediaOf(f: FeatureView): boolean[] {
  const m = f.scenarioMedia;
  return m && m.length === f.scenarios ? [...m] : Array.from({ length: f.scenarios }, () => false);
}

/** How many windows of each state carry media: the shader draws them first in
 * their state's group. */
export function mediaCounts(f: Pick<Floor3D, "windows" | "media">): Record<ScenarioState, number> {
  const out: Record<ScenarioState, number> = { proven: 0, unbacked: 0, open: 0 };
  f.windows.forEach((s, i) => {
    if (f.media[i]) out[s] += 1;
  });
  return out;
}

/** A storey's drift and its media in the one float the shader has left for them:
 * drift in the lowest bit, then the media windows of each state in six bits each
 * (proven, unbacked, open). A tower's storey sets the proven count to 1 when its
 * scenario carries media. Exact in a float up to 2^24. */
export function driftAndMedia(drift: boolean, media: Record<ScenarioState, number>): number {
  const six = (n: number) => Math.min(63, Math.max(0, n));
  return (
    (drift ? 1 : 0) + 2 * (six(media.proven) + 64 * six(media.unbacked) + 4096 * six(media.open))
  );
}

/** How many windows of each state a storey (or several) has. */
export function countStates(windows: ScenarioState[]): Record<ScenarioState, number> {
  const out: Record<ScenarioState, number> = { proven: 0, unbacked: 0, open: 0 };
  for (const w of windows) out[w] += 1;
  return out;
}

/** The windows as the shader draws them: grouped by state, in `WINDOW_ORDER`. */
export function drawnWindows(windows: ScenarioState[]): ScenarioState[] {
  const c = countStates(windows);
  return WINDOW_ORDER.flatMap((s) => Array.from({ length: c[s] }, () => s));
}

export type World = {
  districts: District3D[];
  buildings: Building3D[];
  floors: Floor3D[];
  /** Extent of all districts on the ground, centred on the origin. */
  width: number;
  depth: number;
  /** The tallest building. */
  height: number;
  /** What the storeys show: test coverage or a count. */
  lens: StoreyLens;
  /** A building per capability, or a tower per record (`CityMode`). */
  mode: CityMode;
};

/** The top of the plates the buildings stand on: as thin as the plan's lines. */
export const PLATE = 0.02;
/** World units per unit of the plan's layout, so a block leaves its building
 * room for a row of windows. */
export const PLAN_SCALE = 1.6;
/** How far a building stands in from the edge of its block, in plan units. */
const BLOCK_MARGIN = 0.25;
/** Where the buildings stand: just above their block on the plate. */
export const PLAN_FLOOR = 0.03;
/** The height the names lie at for the depth test: just above the plates and
 * blocks they are written beside, and below every building (`names3d.ts`). */
export const NAME_HEIGHT = PLAN_FLOOR - 0.002;
/** The height of a storey: one record. */
export const STOREY_HEIGHT = 1;
/** The widest a building's side grows, in world units: a capability with
 * many records stands slender on its large block. */
const FOOTPRINT_MOST = 6;
/** In Towers mode, the height of a tower's storey: one scenario. */
export const TOWER_STOREY = 0.5;
/** The share of its cell a tower's side takes; the rest is the gap. */
const TOWER_FILL = 0.62;
/** The widest a tower's side grows, in world units. */
const TOWER_MOST = 2.4;

/** Packs `count` towers in a grid on the block inside `area`, row by row,
 * centred: square cells, as many columns as the block's shape asks for, each
 * cell no larger than `step` (world units), so towers stand as close as the
 * plan's records, whatever their count. */

// @facet: registry/coverage/city-modes
export function towerGrid(
  area: Rect3D,
  count: number,
  step = Infinity,
): (Rect3D & { cell: number })[] {
  if (count <= 0) return [];
  const w = Math.max(1e-6, area.x1 - area.x0);
  const d = Math.max(1e-6, area.z1 - area.z0);
  const cols = Math.max(1, Math.min(count, Math.round(Math.sqrt((count * w) / d))));
  const rows = Math.ceil(count / cols);
  const cell = Math.min(step, w / cols, d / rows);
  const side = Math.min(TOWER_MOST, cell * TOWER_FILL);
  const x0 = (area.x0 + area.x1) / 2 - (cols * cell) / 2;
  const z0 = (area.z0 + area.z1) / 2 - (rows * cell) / 2;
  return Array.from({ length: count }, (_, i) => {
    const cx = x0 + ((i % cols) + 0.5) * cell;
    const cz = z0 + (Math.floor(i / cols) + 0.5) * cell;
    return { x0: cx - side / 2, x1: cx + side / 2, z0: cz - side / 2, z1: cz + side / 2, cell };
  });
}

/** A tower's storeys: one per scenario, and one for a record without any,
 * so it still stands. */
export function towerStoreys(f: FeatureView): number {
  return Math.max(1, f.scenarios);
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

function kindOf(f: FeatureView): FloorKind {
  return f.lifecycle === "planned"
    ? "planned"
    : f.lifecycle === "deprecated"
      ? "deprecated"
      : "active";
}

/** Lays the registry out as a city, on the plan's own layout: a district is
 * an area's plate, a capability's block stands where the plan puts it with
 * its building in the middle of it, and its records are the building's
 * storeys in the order they come. */

// @facet: registry/coverage/product-city
// @facet-role: related
export function buildWorld(
  domains: DomainView[],
  features: FeatureView[],
  lens: StoreyLens = "tests",
  mode: CityMode = "buildings",
): World {
  const districts: District3D[] = [];
  const buildings: Building3D[] = [];
  const floors: Floor3D[] = [];
  const plan = layoutCity(domains, features);
  const S = PLAN_SCALE;
  const spanX = Math.max(1, ...plan.districts.map((d) => d.x + d.w));
  const spanY = Math.max(1, ...plan.districts.map((d) => d.y + d.d));
  // The plan's (x, y) on the ground is the world's (x, z), centred on the origin.
  const X = (x: number) => (x - spanX / 2) * S;
  const Z = (y: number) => (y - spanY / 2) * S;
  const blocks = new Map(plan.blocks.map((b) => [b.key, b]));

  domains.forEach((d, di) => {
    const p = plan.districts[di];
    const district: District3D = {
      index: di,
      id: d.id,
      title: d.title,
      x0: X(p.x),
      z0: Z(p.y),
      x1: X(p.x + p.w),
      z1: Z(p.y + p.d),
      buildings: [],
      records: 0,
      scenarios: 0,
      proven: 0,
      height: PLATE,
    };
    d.capabilities.forEach((c) => {
      const key = `${d.id}/${c.id}`;
      const block = blocks.get(key)!;
      const lot = {
        x0: X(block.x),
        z0: Z(block.y),
        x1: X(block.x + block.w),
        z1: Z(block.y + block.d),
      };
      const m = BLOCK_MARGIN * S;
      const cx = (lot.x0 + lot.x1) / 2;
      const cz = (lot.z0 + lot.z1) / 2;
      const hx = Math.min(FOOTPRINT_MOST, lot.x1 - lot.x0 - 2 * m) / 2;
      const hz = Math.min(FOOTPRINT_MOST, lot.z1 - lot.z0 - 2 * m) / 2;
      const building: Building3D = {
        index: buildings.length,
        key,
        domain: d.id,
        capability: c.id,
        title: c.title,
        district: di,
        cx,
        cz,
        x0: cx - hx,
        x1: cx + hx,
        z0: cz - hz,
        z1: cz + hz,
        top: PLATE,
        lot,
        floors: [],
        scenarios: 0,
        proven: 0,
      };
      for (const f of features) {
        if (f.domain !== d.id || f.capability !== c.id) continue;
        const floor: Floor3D = {
          index: floors.length,
          feature: f,
          building: building.index,
          district: di,
          level: building.floors.length,
          kind: kindOf(f),
          windows: windowsOf(f),
          media: mediaOf(f),
          lensColour: lens === "tests" ? null : storeyColour(f, lens),
        };
        floors.push(floor);
        building.floors.push(floor.index);
        building.scenarios += f.scenarios;
        building.proven += Math.min(f.proven, f.scenarios);
      }
      building.top = building.floors.length
        ? PLAN_FLOOR + building.floors.length * STOREY_HEIGHT
        : PLATE;
      if (mode === "towers" && building.floors.length) {
        // Its records stand as towers packed on the block; the building is
        // the room they take, as tall as the tallest of them.
        const grid = towerGrid(
          { x0: lot.x0 + m, x1: lot.x1 - m, z0: lot.z0 + m, z1: lot.z1 - m },
          building.floors.length,
          RECORD_STEP * S,
        );
        building.floors.forEach((fi, i) => {
          const f = floors[fi];
          f.tower = { ...grid[i], top: PLAN_FLOOR + towerStoreys(f.feature) * TOWER_STOREY };
        });
        const towers = building.floors.map((fi) => floors[fi].tower!);
        building.x0 = Math.min(...towers.map((t) => t.x0));
        building.x1 = Math.max(...towers.map((t) => t.x1));
        building.z0 = Math.min(...towers.map((t) => t.z0));
        building.z1 = Math.max(...towers.map((t) => t.z1));
        building.top = Math.max(...towers.map((t) => t.top));
      }
      buildings.push(building);
      district.buildings.push(building.index);
      district.records += building.floors.length;
      district.scenarios += building.scenarios;
      district.proven += building.proven;
    });
    districts.push(district);
  });
  for (const d of districts)
    d.height = Math.max(PLATE, ...d.buildings.map((i) => buildings[i].top));
  const height = Math.max(PLATE, ...buildings.map((b) => b.top));
  return {
    districts,
    buildings,
    floors,
    width: spanX * S,
    depth: spanY * S,
    height,
    lens,
    mode,
  };
}

/** A building as a whole ---------------------------------------------------------------------- */

/** The median of some numbers: the middle one of an odd count, the mean of
 * the two middle ones of an even count; null for none. */
export function medianOf(values: readonly number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** What a storey says in the world's lens, as a number: the share of its
 * scenarios with a test, or its count of bug fixes or deviations. Null when
 * it says nothing there: a planned record or one without scenarios in test
 * coverage (its storey wears the planning wash or the faint colour), a
 * record without the count in a count lens (not measured). */
export function storeyValue(f: Floor3D, lens: StoreyLens): number | null {
  if (lens !== "tests") return storeyCount(f.feature, lens);
  if (f.kind === "planned") return null;
  return testedShare(f.feature.proven, f.feature.scenarios);
}

/** How a building does as a whole: the median of its storeys' values
 * (`storeyValue`, `medianOf`). A storey without a value does not count,
 * unless more than half of the storeys have none: then the building has none
 * either (`value` null), and `planned` says whether most of those are planned
 * records. With exactly half without a value, the other half decide. In a
 * count lens the median is a count, so a mean of two middle storeys rounds
 * half up: 0 and 1 fixes or deviations make a building with one, in both
 * lenses alike. */
export function buildingMedian(
  world: World,
  b: Building3D,
): { value: number | null; planned: boolean } {
  const floors = b.floors.map((fi) => world.floors[fi]);
  const values: number[] = [];
  let planned = 0;
  for (const f of floors) {
    const v = storeyValue(f, world.lens);
    if (v != null) values.push(v);
    else if (f.kind === "planned") planned += 1;
  }
  const without = floors.length - values.length;
  if (!floors.length || without * 2 > floors.length)
    return { value: null, planned: planned * 2 > without };
  const median = medianOf(values);
  if (median == null || world.lens === "tests") return { value: median, planned: false };
  return { value: Math.floor(median + 0.5), planned: false };
}

/** The one colour of a building seen as a whole, as "Areas" shows it: its
 * storeys' colour rule (`planTint`) applied to their median
 * (`buildingMedian`). */

// @facet: registry/coverage/product-city
// @facet-role: related
export function medianTint(p: Palette, world: World, b: Building3D): Rgb {
  const { value, planned } = buildingMedian(world, b);
  return valueTint(p, world.lens, value, planned);
}

/** The colour of a value in a lens (`storeyValue`): a count's band, or the
 * share with a test from orange to green; without a value not measured, the
 * planning wash for a planned record, or faint for one without scenarios. */
export function valueTint(
  p: Palette,
  lens: StoreyLens,
  value: number | null,
  planned: boolean,
): Rgb {
  if (lens !== "tests")
    return p.storeys[value == null ? UNMEASURED_COLOUR : countColour(value, lens)] ?? p.rest;
  if (value == null) return planned ? p.planWash : p.faint;
  return cityMix(p.warn, p.ok, value);
}

/** Proven share of a district or building, 0 when it has no scenario. */
export function shareOf(x: { scenarios: number; proven: number }): number {
  return x.scenarios ? x.proven / x.scenarios : 0;
}

/** Camera -------------------------------------------------------------------------------------- */

/** An orbit camera: it looks at a target from a distance, turned and tilted. */
export type Camera = {
  tx: number;
  ty: number;
  tz: number;
  /** Turn about the vertical axis, in radians. */
  yaw: number;
  /** Tilt above the ground, in radians. */
  pitch: number;
  dist: number;
  /** The distance of the home view. At it and beyond, the view is the plan:
   * almost without perspective, in the plan's flat colours and lines.
   * Without it the view is always in perspective. */
  home?: number;
};

export const VIEW = {
  /** The plan's angle: the city seen from its front corner, at the
   * isometric tilt, so the home view lies over the plan line for line. */
  yaw: Math.PI / 4,
  pitch: Math.atan(Math.SQRT1_2),
  /** Half the vertical field of view, in radians. */
  half: 0.35,
  near: 0.5,
  far: 2000,
  minDist: 10,
  maxDist: 1000,
  minPitch: 0.14,
  maxPitch: 1.45,
  /** Radians per pixel of drag. */
  turnPerPx: 0.006,
  tiltPerPx: 0.005,
  /** World units per pixel of pan, per unit of distance. */
  panPerPx: 0.0016,
  /** Districts become blocks this far beyond the view of the whole product, tallest tower included. */
  farBeyond: 1.3,
  /** Nearer than this, a click chooses a storey instead of a building. */
  nearTo: 60,
  /** With the wiring shown, the view may tilt below street level: the tilt it
   * goes to there, and the lowest tilt. */
  underPitch: -0.68,
  minUnderPitch: -1.2,
} as const;

export type Level = "far" | "mid" | "near";

/** Half the field of view of the plan: so narrow that the view is as good as
 * without perspective. */
const PLAN_HALF = 0.005;
/** The plan gives way to perspective between the home distance and this share of it. */
export const PLAN_UNTIL = 0.45;
const smooth = (lo: number, hi: number, v: number) => {
  const t = clamp((v - lo) / (hi - lo), 0, 1);
  return t * t * (3 - 2 * t);
};

/** How much of the plan the view is: 1 at the home distance and beyond, 0
 * once zoomed in to `PLAN_UNTIL` of it, and towards 0 as the view tilts down
 * to the street. Zooming and tilting move through it continuously; nothing
 * of it is played as an animation. Only the camera's lens and the look of
 * the buildings follow it, with their seams and windows the less of the
 * plan the view is; every building stays where it is and as tall. */

export function flatOf(c: Camera): number {
  if (!c.home) return 0;
  return smooth(c.home * PLAN_UNTIL, c.home, c.dist) * smooth(0.05, VIEW.pitch * 0.75, c.pitch);
}

/** The lens the camera looks through: half its field of view, and how far its
 * eye stands from the target. A narrower lens stands farther back, so the
 * target keeps its size on the screen whatever the lens. */

function lensOf(c: Camera) {
  const wide = Math.tan(VIEW.half);
  const tan = wide + (Math.tan(PLAN_HALF) - wide) * flatOf(c);
  return { tan, eye: (c.dist * wide) / tan };
}

/** The height up to which the home view keeps the city in frame; a taller tower may leave it at the top. */
export const FIT_HEIGHT = 16;

/** The distance at which the whole product fits a view of this aspect, seen
 * from the home angle, with a margin of `margin` of the view on each side.
 * By default only the first `FIT_HEIGHT` units of height count: one tower of a
 * hundred storeys must not shrink the rest of the city out of reading. */

export function fitDistance(
  world: World,
  aspect: number,
  margin = 0.06,
  upTo: number = FIT_HEIGHT,
): number {
  const xs = [-world.width / 2, world.width / 2];
  const zs = [-world.depth / 2, world.depth / 2];
  const ys = [0, Math.min(world.height, upTo)];
  const corners: Vec3[] = [];
  for (const x of xs) for (const y of ys) for (const z of zs) corners.push([x, y, z]);
  const lim = 1 - margin * 2;
  const fits = (dist: number) => {
    // Seen as the home view sees it: as the plan.
    const m = viewProjection(
      { tx: 0, ty: 0, tz: 0, yaw: VIEW.yaw, pitch: VIEW.pitch, dist, home: dist },
      aspect,
    );
    return corners.every((p) => {
      const q = project(m, p, 2, 2);
      return !!q && Math.abs(q[0] - 1) <= lim && Math.abs(q[1] - 1) <= lim;
    });
  };
  let lo: number = VIEW.minDist;
  let hi: number = VIEW.maxDist;
  if (fits(lo)) return lo;
  if (!fits(hi)) return hi;
  for (let i = 0; i < 40; i += 1) {
    const mid = (lo + hi) / 2;
    if (fits(mid)) hi = mid;
    else lo = mid;
  }
  return hi;
}

/** Room the plan leaves around the city, in units of its layout. */
const PLAN_PAD = 2.2;

/** The home view as the plan frames itself: the plates and the buildings
 * seen from the plan's angle, with the plan's margin around them, centred and
 * as large as the view allows. `at` is the ground point in the middle. */

export function homeView(world: World, aspect: number): { dist: number; at: Vec3 } {
  // The plan's isometric axes, in world units: x and z run down to either side.
  const iso = (x: number, y: number, z: number): [number, number] => [
    (x - z) * Math.cos(Math.PI / 6),
    (x + z) * 0.5 - y,
  ];
  const points: [number, number][] = [];
  for (const d of world.districts)
    for (const x of [d.x0, d.x1]) for (const z of [d.z0, d.z1]) points.push(iso(x, 0, z));
  // A building counts up to `FIT_HEIGHT`: one capability of a hundred records
  // must not shrink the whole city to a corner of the picture.
  for (const b of world.buildings)
    if (b.floors.length)
      for (const x of [b.x0, b.x1])
        for (const z of [b.z0, b.z1]) points.push(iso(x, Math.min(b.top, FIT_HEIGHT), z));
  if (!points.length) return { dist: VIEW.minDist * 4, at: [0, 0, 0] };
  const xs = points.map((q) => q[0]);
  const ys = points.map((q) => q[1]);
  const pad = PLAN_PAD * PLAN_SCALE;
  const width = Math.max(...xs) - Math.min(...xs) + pad * 2;
  const height = Math.max(...ys) - Math.min(...ys) + pad * 2;
  const sx = (Math.max(...xs) + Math.min(...xs)) / 2;
  const sy = (Math.max(...ys) + Math.min(...ys)) / 2;
  // The plan's unit is the length of a ground axis on its drawing; seen from
  // the same angle, the camera draws it √(2/3) as long.
  const k = Math.sqrt(2 / 3);
  const half = Math.tan(VIEW.half);
  const dist = Math.max((height * k) / 2 / half, (width * k) / 2 / (half * aspect));
  const across = sx / Math.cos(Math.PI / 6);
  return {
    dist: clamp(dist, VIEW.minDist, VIEW.maxDist),
    at: [(2 * sy + across) / 2, 0, (2 * sy - across) / 2],
  };
}

/** The distance of the home view, see `homeView`. */
export function homeDistance(world: World, aspect: number): number {
  return homeView(world, aspect).dist;
}

/** The home view, looking at `at`; `under` looks at the city from below street level. */
export function homeCamera(dist: number, under = false, at: Vec3 = [0, 0, 0]): Camera {
  return {
    tx: at[0],
    ty: at[1],
    tz: at[2],
    yaw: VIEW.yaw,
    pitch: under ? VIEW.underPitch : VIEW.pitch,
    dist,
    home: dist,
  };
}

/** Where the view chooses areas: beyond the home view, and beyond the view
 * that holds the whole product with its tallest building, so every building
 * can be chosen before only the areas can. */

export function farDistance(world: World, aspect: number): number {
  return (
    Math.max(homeDistance(world, aspect), fitDistance(world, aspect, 0.06, Infinity)) *
    VIEW.farBeyond
  );
}

/** The tilt of "Records": low enough to look at the storeys' sides and their
 * windows rather than at the roofs (measured: about 18°; at 12° the tall
 * towers in front leave the picture at the top). */
export const RECORDS_PITCH = 0.32;

/** The share of the threshold of "Areas" either side of it over which the
 * storeys' detail blends with the buildings' one colour. */
export const DETAIL_BAND = 0.12;

/** Where "Areas" begins for a product whose blocks begin at `farAt`: there,
 * or nearer in a product so large that its blend band would end beyond the
 * farthest view. The level, the detail and the view of "Areas" all use it,
 * so "Areas" can always be reached. */
export function areasAt(farAt: number): number {
  return Math.min(farAt, VIEW.maxDist / (1 + DETAIL_BAND));
}

/** The level of detail at a distance, for a product whose blocks begin at `farAt`. */
export function levelOf(dist: number, farAt: number): Level {
  if (dist < nearOf(farAt)) return "near";
  return dist > areasAt(farAt) ? "far" : "mid";
}

/** How much of the storeys' detail the view shows at a distance: 1 nearer
 * than "Areas", with every storey's colour, seam and windows; 0 at "Areas",
 * where each building wears one colour (`medianTint`). It blends across the
 * level's own threshold (`areasAt`, `levelOf`), as the distance moves, so
 * zooming through it never pops and never waits for an animation. */
export function detailOf(dist: number, farAt: number): number {
  const at = areasAt(farAt);
  return 1 - smooth(at * (1 - DETAIL_BAND), at * (1 + DETAIL_BAND), dist);
}

/** Nearer than this, a click chooses a storey. Storeys are chosen once the
 * plan's look has mostly given way to the city: in a small product, whose
 * home view is close, that is nearer than in a large one. */
export function nearOf(farAt: number): number {
  return Math.min(VIEW.nearTo, (farAt / VIEW.farBeyond) * 0.6);
}

/** The distance of "Records": as far as it can be while the plan's look has
 * wholly given way to the city, so the windows show, and a click still
 * chooses a storey. */
export function recordsDistance(home: number, farAt: number): number {
  return Math.max(VIEW.minDist, Math.min(home * PLAN_UNTIL, nearOf(farAt) * 0.95));
}

export function eyeOf(c: Camera): Vec3 {
  const dist = lensOf(c).eye;
  const flat = Math.cos(c.pitch) * dist;
  return [
    c.tx + flat * Math.sin(c.yaw),
    c.ty + dist * Math.sin(c.pitch),
    c.tz + flat * Math.cos(c.yaw),
  ];
}

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (v: Vec3): Vec3 => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

/** The camera's own axes: right, up, and back (from the target to the eye). */
export function axesOf(c: Camera) {
  const eye = eyeOf(c);
  const back = unit([eye[0] - c.tx, eye[1] - c.ty, eye[2] - c.tz]);
  const right = unit(cross([0, 1, 0], back));
  const up = cross(back, right);
  return { eye, right, up, back };
}

/** View and projection in one column-major 4 × 4 matrix. */
export function viewProjection(c: Camera, aspect: number): Float32Array {
  const { eye, right, up, back } = axesOf(c);
  const lens = lensOf(c);
  const f = 1 / lens.tan;
  // A lens farther back starts drawing just before the city, so the plan's
  // thin plates keep their order in the depth buffer.
  const n = Math.max(VIEW.near, lens.eye - c.dist * 2.5);
  const fa = VIEW.far + lens.eye;
  // Rows of the view matrix.
  const view = [
    [right[0], right[1], right[2], -dot(right, eye)],
    [up[0], up[1], up[2], -dot(up, eye)],
    [back[0], back[1], back[2], -dot(back, eye)],
    [0, 0, 0, 1],
  ];
  const proj = [
    [f / aspect, 0, 0, 0],
    [0, f, 0, 0],
    [0, 0, (fa + n) / (n - fa), (2 * fa * n) / (n - fa)],
    [0, 0, -1, 0],
  ];
  const out = new Float32Array(16);
  for (let r = 0; r < 4; r += 1)
    for (let col = 0; col < 4; col += 1) {
      let s = 0;
      for (let k = 0; k < 4; k += 1) s += proj[r][k] * view[k][col];
      out[col * 4 + r] = s;
    }
  return out;
}

/** A world point on the screen, in pixels of a `w` × `h` view, or null when it
 * lies behind the camera. */

export function project(m: Float32Array, p: Vec3, w: number, h: number): [number, number] | null {
  const x = m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12];
  const y = m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13];
  const q = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15];
  if (q <= 0.2) return null;
  return [((x / q) * 0.5 + 0.5) * w, (1 - ((y / q) * 0.5 + 0.5)) * h];
}

export type Ray = { origin: Vec3; dir: Vec3 };

/** The ray through a point of the view; `nx`, `ny` run from −1 to 1, y up. */
export function rayAt(c: Camera, nx: number, ny: number, aspect: number): Ray {
  const { eye, right, up, back } = axesOf(c);
  const t = lensOf(c).tan;
  const dir = unit(
    [0, 1, 2].map((i) => -back[i] + nx * t * aspect * right[i] + ny * t * up[i]) as Vec3,
  );
  return { origin: eye, dir };
}

/** Distance along the ray to an axis-aligned box, or null when it misses. */
export function hitBox(ray: Ray, lo: Vec3, hi: Vec3): number | null {
  let near = -Infinity;
  let far = Infinity;
  for (let i = 0; i < 3; i += 1) {
    const d = ray.dir[i];
    if (Math.abs(d) < 1e-12) {
      if (ray.origin[i] < lo[i] || ray.origin[i] > hi[i]) return null;
      continue;
    }
    let a = (lo[i] - ray.origin[i]) / d;
    let b = (hi[i] - ray.origin[i]) / d;
    if (a > b) [a, b] = [b, a];
    near = Math.max(near, a);
    far = Math.min(far, b);
  }
  if (far < Math.max(near, 0)) return null;
  return Math.max(near, 0);
}

/** Where the ray meets the ground, or the level plane at height `y`, from
 * above or from below it, or null when it points away from it. */
export function groundAt(ray: Ray, y = 0): Vec3 | null {
  if (Math.abs(ray.dir[1]) <= 1e-9) return null;
  const t = (y - ray.origin[1]) / ray.dir[1];
  if (t <= 0) return null;
  return [ray.origin[0] + ray.dir[0] * t, y, ray.origin[2] + ray.dir[2] * t];
}

/** What of the city the ray meets first: a point on the nearest building's
 * roof or side, else on the ground; null when it meets neither, as above the
 * horizon. */
export function anchorAt(world: World, ray: Ray): Vec3 | null {
  let best: number | null = null;
  // In Towers mode only the towers themselves, never the gaps between them.
  const boxes: [Vec3, Vec3][] =
    world.mode === "towers"
      ? world.floors.map((f) => floorBox(world, f.index))
      : world.buildings
          .filter((b) => b.floors.length)
          .map((b) => [
            [b.x0, PLAN_FLOOR, b.z0],
            [b.x1, b.top, b.z1],
          ]);
  for (const [lo, hi] of boxes) {
    const t = hitBox(ray, lo, hi);
    if (t !== null && t > 0 && (best === null || t < best)) best = t;
  }
  if (best === null) return groundAt(ray);
  const t = best;
  return [0, 1, 2].map((i) => ray.origin[i] + ray.dir[i] * t) as Vec3;
}

/** How far beyond the city's footprint the ground still counts as the
 * city's, for an anchor. */
const ROOM = 20;

/** The target may wander only a little beyond the city across, and may not
 * rise above the tallest building or tower near it, within the camera's
 * distance across the ground: higher, a flat view would look over the
 * buildings it shows into the empty sky. A target that already stands
 * higher, as on a tall record, is never pulled down: the clamp only refuses
 * a rise, so no step makes the view jump. */
function keepTarget(c: Camera, world: World, prev: Camera): Camera {
  const bx = world.width / 2 + ROOM;
  const bz = world.depth / 2 + ROOM;
  const tx = clamp(c.tx, -bx, bx);
  const tz = clamp(c.tz, -bz, bz);
  const top = Math.max(
    topNear(world, tx, tz, Math.max(prev.dist, c.dist)),
    Math.min(prev.ty, world.height),
  );
  return { ...c, tx, tz, ty: clamp(c.ty, 0, top) };
}

/** The top of the tallest storey or tower within `r` of (`x`, `z`) across
 * the ground; 0 where there is none. */
export function topNear(world: World, x: number, z: number, r: number): number {
  let top = 0;
  for (const f of world.floors) {
    const [lo, hi] = floorBox(world, f.index);
    if (hi[1] <= top) continue;
    const dx = Math.max(lo[0] - x, 0, x - hi[0]);
    const dz = Math.max(lo[2] - z, 0, z - hi[2]);
    if (dx * dx + dz * dz <= r * r) top = hi[1];
  }
  return top;
}

/** How much of the view's height one storey of a tower takes at the nearest
 * zoom of Towers mode: enough to tell a scenario from the next and to point
 * at it. */
export const TOWER_STOREY_SHARE = 1 / 8;

/** The nearest the camera comes. A tower's storey is half a building's, and
 * the towers are slim, so Towers mode lets the camera come as near as one
 * storey takes `TOWER_STOREY_SHARE` of the view's height at the target. */
export function nearestDist(world: Pick<World, "mode">): number {
  if (world.mode !== "towers") return VIEW.minDist;
  return Math.min(VIEW.minDist, TOWER_STOREY / (2 * Math.tan(VIEW.half) * TOWER_STOREY_SHARE));
}

/** Whether the eye stands inside a building's storey or a tower, or nearer
 * to one than the view starts drawing: from there the view would show the
 * box's inside, the empty background behind its faces. */
function inBuilding(world: World, c: Camera): boolean {
  const eye = eyeOf(c);
  const m = VIEW.near;
  return world.floors.some((f) => {
    const [lo, hi] = floorBox(world, f.index);
    return [0, 1, 2].every((i) => eye[i] > lo[i] - m && eye[i] < hi[i] + m);
  });
}

/** Whether a step from `c` to `next` would take the eye into a building or a
 * tower. One that starts with the eye inside already is always taken: the
 * eye can always leave. */
function entersBuilding(world: World, c: Camera, next: Camera): boolean {
  return inBuilding(world, next) && !inBuilding(world, c);
}

/** The camera at `dist`, within the distance limits; a step in that would
 * take the eye into a building or a tower is not taken, and a step out that
 * would back it into one behind goes on past it, so zooming out never sticks. */
export function zoomTo(c: Camera, dist: number, world: World): Camera {
  const next = { ...c, dist: clamp(dist, nearestDist(world), VIEW.maxDist) };
  if (!entersBuilding(world, c, next)) return next;
  if (next.dist <= c.dist) return c;
  for (let d = next.dist * 1.05; d <= VIEW.maxDist; d *= 1.05) {
    const past = { ...c, dist: d };
    if (!inBuilding(world, past)) return past;
  }
  return c;
}

/** `c`, or where its eye would stand inside a building or a tower, the
 * nearest camera that looks at the same target from outside: nearer along
 * the same line first, down to the nearest distance, and else a little
 * steeper, over what stands in the way. */
export function clearOfBuildings(world: World, c: Camera): Camera {
  if (!inBuilding(world, c)) return c;
  for (let d = c.dist * 0.95; d >= nearestDist(world); d *= 0.95) {
    const near = { ...c, dist: d };
    if (!inBuilding(world, near)) return near;
  }
  for (let p = c.pitch + 0.02; p < VIEW.maxPitch; p += 0.02) {
    const steep = { ...c, pitch: p };
    if (!inBuilding(world, steep)) return steep;
  }
  return { ...c, pitch: VIEW.maxPitch };
}

/** Farther than this many target distances, a point the ray meets is no
 * anchor: at a flat tilt the ground there lies near the horizon, where a
 * small turn of the ray moves it by a block. */
const ANCHOR_REACH = 4;

/** The point a zoom about a point of the view holds under it, and the
 * point of the view, across, it is held under: what of the city the ray
 * meets (`anchorAt`: a tower, a building's roof or side, or the ground) when
 * it is near enough, under the pointer itself. Else, as beside a tower at a
 * flat tilt or above the horizon, the zoom keeps the pointer's height but
 * goes about the middle across: the point at the target's depth on the
 * plane through the target across the view, straight above or below it,
 * no lower than the ground and no higher than the city's top. Held under
 * the pointer's side instead, it would draw the view sideways off the city
 * into empty air step by step. */
export type ZoomFocus = { anchor: Vec3; nx: number };

export function zoomFocus(
  c: Camera,
  nx: number,
  ny: number,
  aspect: number,
  world: World,
): ZoomFocus {
  const ray = rayAt(c, nx, ny, aspect);
  const reach = lensOf(c).eye;
  const hit = anchorAt(world, ray);
  const far = (p: Vec3) =>
    Math.hypot(p[0] - ray.origin[0], p[1] - ray.origin[1], p[2] - ray.origin[2]) >
    reach * ANCHOR_REACH;
  // What the reader points at stands in the city, or on the ground within
  // its footprint, in view. Open ground beyond the city is no anchor: a zoom
  // towards it would draw the view off the city.
  const within = (p: Vec3) =>
    Math.abs(p[0]) <= world.width / 2 + ROOM && Math.abs(p[2]) <= world.depth / 2 + ROOM;
  if (hit && !far(hit) && within(hit)) return { anchor: hit, nx };
  // Else the middle column of the view at the pointer's height.
  const mid = rayAt(c, 0, ny, aspect);
  const { back } = axesOf(c);
  const t = reach / Math.max(1e-6, -dot(mid.dir, back));
  const p = [0, 1, 2].map((i) => mid.origin[i] + mid.dir[i] * t) as Vec3;
  const bx = world.width / 2 + ROOM;
  const bz = world.depth / 2 + ROOM;
  return {
    anchor: [clamp(p[0], -bx, bx), clamp(p[1], 0, world.height), clamp(p[2], -bz, bz)],
    nx: 0,
  };
}

/** How long after a wheel step, and how few pixels of pointer travel, the
 * next step still belongs to the same gesture. */
export const WHEEL_GESTURE = { ms: 250, px: 4 } as const;

/** The anchor of a wheel step: the gesture's own while it lasts, else a new
 * one (`fresh`). */
export function wheelAnchor<T extends { x: number; y: number; at: number }>(
  last: T | null,
  x: number,
  y: number,
  now: number,
  fresh: () => T,
): T {
  if (
    last &&
    now - last.at <= WHEEL_GESTURE.ms &&
    Math.hypot(x - last.x, y - last.y) <= WHEEL_GESTURE.px
  )
    return last;
  return fresh();
}

/** A wheel gesture: its anchor and the point of the view across it is held
 * under, and where and when its last step was. */
export type WheelGesture = ZoomFocus & { x: number; y: number; at: number };

/** One wheel step at the pixel `x`, `y` (view coordinates `nx`, `ny`): the
 * camera after it, and the gesture it now belongs to. */
export function wheelZoom(
  c: Camera,
  factor: number,
  at: { x: number; y: number; nx: number; ny: number; aspect: number; now: number },
  world: World,
  last: WheelGesture | null,
): { camera: Camera; gesture: WheelGesture } {
  // An anchor the camera has passed, behind the eye, is held no longer.
  const eye = eyeOf(c);
  const ahead = (p: Vec3) => dot([0, 1, 2].map((i) => p[i] - eye[i]) as Vec3, axesOf(c).back) < 0;
  const held = wheelAnchor(last && ahead(last.anchor) ? last : null, at.x, at.y, at.now, () => ({
    ...zoomFocus(c, at.nx, at.ny, at.aspect, world),
    x: at.x,
    y: at.y,
    at: at.now,
  }));
  const camera = zoomAt(c, factor, held.nx, at.ny, at.aspect, world, held.anchor);
  // A step that only dollied, as where a building stood in the way, ends
  // the gesture: the next one takes what is under the pointer then.
  const plain =
    camera.dist !== c.dist && camera.tx === c.tx && camera.ty === c.ty && camera.tz === c.tz;
  return {
    camera,
    gesture: {
      anchor: held.anchor,
      nx: held.nx,
      x: at.x,
      y: at.y,
      at: plain ? -Infinity : at.now,
    },
  };
}

/** Below this steepness the pointer's ray runs too flat to hold the anchor
 * by moving the target along the level: a small step would need a long way. */
const FLAT_RAY = 0.25;

/** How far a zoom step out may move the target to keep it on the ground, in
 * shares of the distance the step changes. */
const GROUND_STEP = 4;

/** Whether `p` lies on `ray`, to rounding. */
function onRayOf(ray: Ray, p: Vec3): boolean {
  const rel = [0, 1, 2].map((i) => p[i] - ray.origin[i]) as Vec3;
  const t = dot(rel, ray.dir);
  const miss = Math.hypot(...[0, 1, 2].map((i) => rel[i] - ray.dir[i] * t));
  return t > 0 && miss <= 1e-6 * Math.max(1, t);
}

/** Zooms by `factor` (above 1 is closer, below 1 farther) about a point of
 * the view, the anchor (`zoomFocus`, or the one given, held for a whole
 * wheel gesture). The camera dollies to its new distance (`zoomTo`), and the
 * eye nears the anchor, or leaves it, by the same share, so the anchor stays
 * where it is in the view and no step moves the target more than the zoom
 * itself. Where the pointer's ray is steep, the eye goes along it to where
 * the target keeps its height instead, so the target moves on the level.
 * The target then keeps to the city (`keepTarget`); where the step would
 * take the eye into a building or a tower, or the dolly had to go on past
 * one behind, the step is a plain dolly about the target. */

export function zoomAt(
  c: Camera,
  factor: number,
  nx: number,
  ny: number,
  aspect: number,
  world: World,
  anchor?: Vec3,
): Camera {
  if (!anchor) ({ anchor, nx } = zoomFocus(c, nx, ny, aspect, world));
  const wanted = clamp(c.dist / factor, nearestDist(world), VIEW.maxDist);
  const moved = zoomTo(c, wanted, world);
  if (moved.dist === c.dist) return c;
  if (moved.dist !== wanted) return moved;
  // The anchor within the same bounds as the target.
  const bx = world.width / 2 + ROOM;
  const bz = world.depth / 2 + ROOM;
  const a: Vec3 = [
    clamp(anchor[0], -bx, bx),
    clamp(anchor[1], 0, world.height),
    clamp(anchor[2], -bz, bz),
  ];
  const ray = rayAt(moved, nx, ny, aspect);
  const t: Vec3 = [c.tx, c.ty, c.tz];
  const held = onRayOf(rayAt(c, nx, ny, aspect), a);
  // The target for the eye on the point's ray where the target stands at
  // `height`: the anchor then stays exactly under the point.
  const off = [0, 1, 2].map((i) => ray.origin[i] - [moved.tx, moved.ty, moved.tz][i]);
  const onRay = (height: number): Vec3 => {
    const along = (a[1] - off[1] - height) / ray.dir[1];
    return [0, 1, 2].map((i) => a[i] - ray.dir[i] * along - off[i]) as Vec3;
  };
  let goal: Vec3;
  if (Math.abs(ray.dir[1]) >= FLAT_RAY && held) {
    // A steep ray: the eye goes along it to where the target keeps its
    // height, so the target moves on the level.
    goal = onRay(c.ty);
  } else {
    // The classic zoom about a point: the target nears the anchor, or
    // leaves it, by the share the distance changes. Through the plan's lens
    // the eye's own distance changes by more, so this share, not the eye's,
    // bounds the step.
    const k = moved.dist / c.dist;
    goal = [0, 1, 2].map((i) => a[i] + (t[i] - a[i]) * k) as Vec3;
    // Zooming out about a point above the target would take the target
    // below the ground: there the eye goes along the ray to where the
    // target meets the ground instead, as long as that step stays as short
    // as the zoom's.
    if (goal[1] < 0 && held && ray.dir[1] < -1e-6) {
      const ground = onRay(0);
      const step = Math.hypot(...[0, 1, 2].map((i) => ground[i] - t[i]));
      if (step <= GROUND_STEP * Math.abs(1 - k) * c.dist) goal = ground;
    }
    // Nor does the target climb or drop by more than a quarter of the
    // distance in one step.
    const most = 0.25 * Math.min(c.dist, moved.dist);
    goal[1] = c.ty + clamp(goal[1] - c.ty, -most, most);
  }
  const next = keepTarget({ ...moved, tx: goal[0], ty: goal[1], tz: goal[2] }, world, c);
  return entersBuilding(world, c, next) ? moved : next;
}

/** Turns and tilts by a drag of `dx`, `dy` pixels; the tilt stays in its
 * range, which reaches below street level only with `under`. With `world`,
 * a step that would take the eye into a building or a tower is not taken. */
export function orbit(c: Camera, dx: number, dy: number, under = false, world?: World): Camera {
  const next = {
    ...c,
    yaw: c.yaw - dx * VIEW.turnPerPx,
    pitch: clamp(
      c.pitch + dy * VIEW.tiltPerPx,
      under ? VIEW.minUnderPitch : VIEW.minPitch,
      VIEW.maxPitch,
    ),
  };
  return world && entersBuilding(world, c, { ...next, dist: c.dist }) ? c : next;
}

/** Moves the target along the ground, as if the drag pulled the ground along;
 * a step that would take the eye into a building or a tower is not taken. */
export function pan(c: Camera, dx: number, dy: number, world: World): Camera {
  const k = c.dist * VIEW.panPerPx;
  const s = Math.sin(c.yaw);
  const co = Math.cos(c.yaw);
  const next = keepTarget(
    { ...c, tx: c.tx + (-co * dx - s * dy) * k, tz: c.tz + (s * dx - co * dy) * k },
    world,
    c,
  );
  return entersBuilding(world, c, next) ? c : next;
}

/** The camera on its way from `a` to `b`; the turn takes the shorter way round. */
export function between(a: Camera, b: Camera, t: number): Camera {
  const e = t * t * (3 - 2 * t);
  const mix = (x: number, y: number) => x + (y - x) * e;
  const turn = Math.atan2(Math.sin(b.yaw - a.yaw), Math.cos(b.yaw - a.yaw));
  return {
    tx: mix(a.tx, b.tx),
    ty: mix(a.ty, b.ty),
    tz: mix(a.tz, b.tz),
    yaw: a.yaw + turn * e,
    pitch: mix(a.pitch, b.pitch),
    dist: mix(a.dist, b.dist),
    home: b.home ?? a.home,
  };
}

/** Places ------------------------------------------------------------------------------------- */

export type Place =
  | { kind: "district"; index: number }
  | { kind: "building"; index: number }
  /** A record's storey, or in Towers mode its tower; `storey` is the
   * scenario's storey of the tower, counted from the ground, where one is
   * meant. */
  | { kind: "floor"; index: number; storey?: number };

/** The id of the scenario a tower's storey stands for: the record's
 * scenarios bottom to top, in their order. A record without scenarios
 * stands as one storey that is no scenario. */
export function scenarioAt(f: Floor3D, storey: number | undefined): string | null {
  if (storey == null) return null;
  return f.feature.scenarioIds?.[storey] ?? null;
}

/** The declared label of the scenario a tower's storey stands for, if it has one. */
export function scenarioLabelAt(f: Floor3D, storey: number | undefined): string | null {
  const id = scenarioAt(f, storey);
  return id ? (f.feature.scenarioLabels?.[id] ?? null) : null;
}

/** The storey of a tower at the height `y`, when it stands for a scenario. */
export function storeyAt(f: Floor3D, y: number): number | undefined {
  if (!f.tower || !f.feature.scenarioIds?.length) return undefined;
  const k = Math.floor((y - PLAN_FLOOR) / TOWER_STOREY);
  return clamp(k, 0, Math.min(towerStoreys(f.feature), f.feature.scenarioIds.length) - 1);
}

/** The path of a place: `domain`, `domain/capability` or the record's id,
 * and a scenario's id after its record's. */
export function pathOf(world: World, p: Place | null): string {
  if (!p) return "";
  if (p.kind === "district") return world.districts[p.index].id;
  if (p.kind === "building") return world.buildings[p.index].key;
  const f = world.floors[p.index];
  const scenario = scenarioAt(f, p.storey);
  return scenario ? `${f.feature.id} · ${scenario}` : f.feature.id;
}

// @facet: registry/coverage/product-city
// @facet-role: related
/** How a place is named to a reader: its path, with a declared label in place
 * of a record's or scenario's id. */
export function placeName(world: World, p: Place | null): string {
  if (!p || p.kind !== "floor") return pathOf(world, p);
  const f = world.floors[p.index];
  const record = f.feature.label ?? f.feature.id;
  const scenario = scenarioAt(f, p.storey);
  return scenario ? `${record} · ${scenarioLabelAt(f, p.storey) ?? scenario}` : record;
}

/** A record's storey in its building: the same box at every zoom. */

export function floorBox(world: World, fi: number): [Vec3, Vec3] {
  const f = world.floors[fi];
  if (f.tower)
    return [
      [f.tower.x0, PLAN_FLOOR, f.tower.z0],
      [f.tower.x1, f.tower.top, f.tower.z1],
    ];
  const b = world.buildings[f.building];
  const y0 = PLAN_FLOOR + f.level * STOREY_HEIGHT;
  return [
    [b.x0, y0, b.z0],
    [b.x1, y0 + STOREY_HEIGHT, b.z1],
  ];
}

/** What a click at a point of the view chooses: from far a district; nearer
 * the building that was hit; at "Records", close up, the storey that was hit. */

export function pick(
  world: World,
  c: Camera,
  farAt: number,
  nx: number,
  ny: number,
  aspect: number,
): Place | null {
  if (!Number.isFinite(nx) || !Number.isFinite(ny)) return null;
  const ray = rayAt(c, nx, ny, aspect);
  const level = levelOf(c.dist, farAt);
  let best: { t: number; i: number } | null = null;
  if (level === "far") {
    // The district as it is drawn: its plate and its buildings.
    for (const d of world.districts) {
      const t = hitBox(ray, [d.x0, 0, d.z0], [d.x1, d.height, d.z1]);
      if (t !== null && (!best || t < best.t)) best = { t, i: d.index };
    }
    return best ? { kind: "district", index: best.i } : null;
  }
  for (const f of world.floors) {
    const [lo, hi] = floorBox(world, f.index);
    const t = hitBox(ray, lo, hi);
    if (t !== null && (!best || t < best.t)) best = { t, i: f.index };
  }
  if (!best) return null;
  // A tower is a record: it is chosen at "Capabilities" too. The storey that
  // was hit is its scenario's (see `chosenAt`).
  if (world.mode === "towers") {
    const y = ray.origin[1] + ray.dir[1] * best.t;
    const storey = storeyAt(world.floors[best.i], y);
    return storey == null
      ? { kind: "floor", index: best.i }
      : { kind: "floor", index: best.i, storey };
  }
  if (level === "near") return { kind: "floor", index: best.i };
  return { kind: "building", index: world.floors[best.i].building };
}

/** What choosing `p` at `level` chooses: in Towers mode a tower's storey,
 * its scenario, only at "Records"; nearer than that the tower, its record. */
export function chosenAt(p: Place, level: Level): Place {
  if (p.kind !== "floor" || p.storey == null || level === "near") return p;
  return { kind: "floor", index: p.index };
}

/** Where the camera goes to look at a place. A building is always seen from
 * close enough that its floors can be chosen next, and as the city: nearer
 * than the plan reaches from the home distance `home`. */

export function viewOfPlace(
  world: World,
  p: Place,
  home = Infinity,
  from?: Camera,
): Partial<Camera> {
  const goal = placeView(world, p, home);
  // Seen from the turn the view has, the eye stands outside every building.
  if (!from || p.kind === "district") return goal;
  const c = clearOfBuildings(world, { ...from, ...goal });
  return { ...goal, dist: c.dist, pitch: c.pitch };
}

function placeView(world: World, p: Place, home: number): Partial<Camera> {
  // A building or a storey is always seen as the city, never as the plan.
  const city = (dist: number) => Math.max(VIEW.minDist, Math.min(dist, home * PLAN_UNTIL));
  if (p.kind === "district") {
    const d = world.districts[p.index];
    return { tx: (d.x0 + d.x1) / 2, ty: 0, tz: (d.z0 + d.z1) / 2, dist: 82, pitch: 0.8 };
  }
  const b = world.buildings[p.kind === "building" ? p.index : world.floors[p.index].building];
  if (p.kind === "building") {
    const h = b.top;
    return {
      tx: b.cx,
      ty: h * 0.45,
      tz: b.cz,
      dist: city(Math.min(VIEW.nearTo - 2, 26 + h * 0.9)),
      pitch: 0.55,
    };
  }
  const [lo, hi] = floorBox(world, p.index);
  if (world.floors[p.index].tower && p.storey != null) {
    // A scenario's storey, seen from the side, as a record's storey is. The
    // view looks down on it a little, so it aims below the storey's middle
    // by what the tilt adds on the way to the tower's side (between its half
    // width straight on and its half diagonal at a corner): the middle of
    // the view then meets this storey, and Enter there chooses it again.
    const pitch = 0.3;
    const half = Math.min(hi[0] - lo[0], hi[2] - lo[2]) / 2;
    const rise = half * ((1 + Math.SQRT2) / 2) * Math.tan(pitch);
    return {
      tx: (lo[0] + hi[0]) / 2,
      // Never below the street, where the view returns from without wiring.
      ty: Math.max(0, PLAN_FLOOR + (p.storey + 0.5) * TOWER_STOREY - rise),
      tz: (lo[2] + hi[2]) / 2,
      dist: city(17),
      pitch,
    };
  }
  if (world.floors[p.index].tower)
    return {
      tx: (lo[0] + hi[0]) / 2,
      ty: hi[1] * 0.45,
      tz: (lo[2] + hi[2]) / 2,
      dist: city(Math.min(VIEW.nearTo - 2, 20 + hi[1] * 0.9)),
      pitch: 0.4,
    };
  return { tx: b.cx, ty: (lo[1] + hi[1]) / 2, tz: b.cz, dist: city(17), pitch: 0.3 };
}

/** The place the camera looks at most directly, for Enter. */
export function placeAtCentre(world: World, c: Camera, farAt: number): Place | null {
  const far = levelOf(c.dist, farAt) === "far";
  const away = (x: number, z: number) => Math.hypot(x - c.tx, z - c.tz);
  if (far) {
    const d = [...world.districts].sort(
      (a, b) =>
        away((a.x0 + a.x1) / 2, (a.z0 + a.z1) / 2) - away((b.x0 + b.x1) / 2, (b.z0 + b.z1) / 2),
    )[0];
    return d ? { kind: "district", index: d.index } : null;
  }
  if (world.mode === "towers") {
    // What a click in the middle of the view would choose; where the middle
    // meets no tower, the tower nearest it, as its record.
    const hit = pick(world, c, farAt, 0, 0, 1);
    if (hit) return chosenAt(hit, levelOf(c.dist, farAt));
    const centre = (f: Floor3D) => {
      const [lo, hi] = floorBox(world, f.index);
      return away((lo[0] + hi[0]) / 2, (lo[2] + hi[2]) / 2);
    };
    const f = [...world.floors].sort((a, b2) => centre(a) - centre(b2) || a.index - b2.index)[0];
    return f ? { kind: "floor", index: f.index } : null;
  }
  const b = world.buildings
    .filter((x) => x.floors.length)
    .sort((a, b2) => away(a.cx, a.cz) - away(b2.cx, b2.cz))[0];
  return b ? { kind: "building", index: b.index } : null;
}

/** Mesh ---------------------------------------------------------------------------------------- */

/** What a surface is; the shader colours by it. */
export const SURFACE = {
  ground: 0,
  plate: 1,
  /** A capability's block under its building, as the plan draws it. */
  lot: 2,
  floor: 3,
  planned: 4,
  deprecated: 5,
  kerb: 6,
  /** Below street level, drawn only with the wiring. */
  wire: 7,
  foundation: 8,
  footprint: 9,
} as const;

/** Floats per vertex: position 3, normal 3, uv 2, place 4, look 4. The
 * city's own triangles carry `CITY_STRIDE` (see there); the wiring only these. */
export const STRIDE = 16;
/** Floats per vertex of the city: `STRIDE`, then the colour of its record's
 * storey 3, the size of its face 2 (width and height of a side, width and
 * depth of a roof, in world units), whether its record has drift 1, and the
 * one colour of its building as a whole 3 (`medianTint`). */
export const CITY_STRIDE = 25;

/** A storey's windows, one per scenario, in world units: together they span
 * the side from `margin` to `margin`, `gap` apart, each as wide as their
 * share of what is left, and stand between `bottom` and `top` of the
 * storey's height. Shared by the shader and `windowSpots`. */
export const WINDOW = { margin: 0.3, gap: 0.12, bottom: 0.3, top: 0.72 } as const;

/** Where the first of `count` windows starts along a side `length` long, how
 * wide each is, and the step from one window to the next. */
export function windowRow(
  count: number,
  length: number,
): { start: number; width: number; step: number } {
  const n = Math.max(1, count);
  const margin = Math.min(WINDOW.margin, length / 4);
  const gap = Math.min(WINDOW.gap, (length - 2 * margin) / (2 * n));
  const width = Math.max(0, (length - 2 * margin - (n - 1) * gap) / n);
  return { start: margin, width, step: width + gap };
}

const glsl = (n: number) => (Number.isInteger(n) ? `${n}.0` : String(n));

/** `windowRow` for the fragment shader, written from the same constants and
 * the same steps: the start, the width and the step of a row of windows. */
export function windowRowGlsl(): string {
  return `vec3 windowRow(float count, float len) {
  float n = max(1.0, count);
  float margin = min(${glsl(WINDOW.margin)}, len / 4.0);
  float gap = min(${glsl(WINDOW.gap)}, (len - 2.0 * margin) / (2.0 * n));
  float width = max(0.0, (len - 2.0 * margin - (n - 1.0) * gap) / n);
  return vec3(margin, width, width + gap);
}`;
}

type Emit = (
  q: Vec3[],
  n: Vec3,
  place: number[],
  look: number[],
  tint: Rgb,
  /** The face's size, see `CITY_STRIDE`. */
  size: number[],
  drift: number,
  whole: Rgb,
) => void;

const NO_TINT: Rgb = [0, 0, 0];

/** Walks the city's faces once: plates, blocks and every building's storeys. */

function walk(
  world: World,
  tintOf: (f: Floor3D) => Rgb,
  wholeOf: (b: Building3D) => Rgb,
  emit: Emit,
) {
  const box = (
    lo: Vec3,
    hi: Vec3,
    place: number[],
    look: number[],
    tint: Rgb,
    drift = 0,
    whole: Rgb = NO_TINT,
    roof = true,
  ) => {
    const [x0, y0, z0] = lo;
    const [x1, y1, z1] = hi;
    // Four sides, each wound so that u runs left to right seen from
    // outside, then the roof.
    const faces: [Vec3[], Vec3][] = [
      [
        [
          [x0, y0, z1],
          [x1, y0, z1],
          [x1, y1, z1],
          [x0, y1, z1],
        ],
        [0, 0, 1],
      ],
      [
        [
          [x1, y0, z0],
          [x0, y0, z0],
          [x0, y1, z0],
          [x1, y1, z0],
        ],
        [0, 0, -1],
      ],
      [
        [
          [x1, y0, z1],
          [x1, y0, z0],
          [x1, y1, z0],
          [x1, y1, z1],
        ],
        [1, 0, 0],
      ],
      [
        [
          [x0, y0, z0],
          [x0, y0, z1],
          [x0, y1, z1],
          [x0, y1, z0],
        ],
        [-1, 0, 0],
      ],
      [
        [
          [x0, y1, z1],
          [x1, y1, z1],
          [x1, y1, z0],
          [x0, y1, z0],
        ],
        [0, 1, 0],
      ],
    ];
    // A side's width and height, or a roof's width and depth.
    const sizeOf = (n: Vec3) => (n[1] ? [x1 - x0, z1 - z0] : [n[0] ? z1 - z0 : x1 - x0, y1 - y0]);
    for (const [q, n] of faces)
      if (roof || !n[1]) emit(q, n, place, look, tint, sizeOf(n), drift, whole);
  };
  const gx = world.width / 2 + 80;
  const gz = world.depth / 2 + 80;
  emit(
    [
      [-gx, -0.02, gz],
      [gx, -0.02, gz],
      [gx, -0.02, -gz],
      [-gx, -0.02, -gz],
    ],
    [0, 1, 0],
    [-1, -1, -1, 0],
    [SURFACE.ground, 0, 0, 0],
    NO_TINT,
    [1, 1],
    0,
    NO_TINT,
  );
  // A district is a plate, its edge the plan's line, and the edge of a
  // chosen one the signal colour (see gl3d). The plate is part of the street
  // the wiring is seen through.
  for (const d of world.districts) {
    const place = [-1, -1, d.index, 0];
    box([d.x0, -0.02, d.z0], [d.x1, PLATE, d.z1], place, [SURFACE.plate, 0, 0, 0], NO_TINT);
  }
  for (const b of world.buildings) {
    const { lot } = b;
    box(
      [lot.x0, PLATE, lot.z0],
      [lot.x1, PLATE + 0.005, lot.z1],
      [b.index, -1, b.district, 0],
      [SURFACE.lot, 0, 0, 0],
      NO_TINT,
    );
  }
  for (const b of world.buildings) {
    const whole = b.floors.length ? wholeOf(b) : NO_TINT;
    for (const fi of b.floors) {
      const f = world.floors[fi];
      const surface =
        f.kind === "planned"
          ? SURFACE.planned
          : f.kind === "deprecated"
            ? SURFACE.deprecated
            : SURFACE.floor;
      if (f.tower) {
        // A tower: a storey per scenario, without windows (no scenarios on
        // its sides, look.y 0), every storey its record's one colour as its
        // tint and its whole, so the tower wears it at every zoom; the drift
        // dot on its top storey.
        const colour = tintOf(f);
        const t = f.tower;
        const storeys = towerStoreys(f.feature);
        // A storey is a scenario, bottom to top, in the order of its windows.
        const withMedia = (k: number) => (f.media[k] ? 1 : 0);
        for (let k = 0; k < storeys; k += 1) {
          const y0 = PLAN_FLOOR + k * TOWER_STOREY;
          const top = k === storeys - 1;
          box(
            [t.x0, y0, t.z0],
            [t.x1, y0 + TOWER_STOREY, t.z1],
            [b.index, fi, b.district, k],
            [surface, 0, -1, 0],
            colour,
            driftAndMedia(top && !!f.feature.drift, {
              proven: withMedia(k),
              unbacked: 0,
              open: 0,
            }),
            colour,
            top,
          );
        }
        continue;
      }
      const c = countStates(f.windows);
      // Only the top storey has a roof: one inside the building would fight
      // the sides for depth from far, and draw the storeys' lines through
      // them where the building should show as one.
      const [lo, hi] = floorBox(world, fi);
      box(
        lo,
        hi,
        [b.index, fi, b.district, f.level],
        // In a count lens a proven count of −1 marks every window as
        // wearing the record's lens colour, its tint.
        [
          surface,
          f.windows.length,
          f.lensColour == null ? c.proven : -1,
          f.lensColour == null ? c.unbacked : 0,
        ],
        tintOf(f),
        // In a count lens the windows are not told apart by state: the media
        // windows are simply the first ones.
        driftAndMedia(
          !!f.feature.drift,
          f.lensColour == null
            ? mediaCounts(f)
            : { proven: f.media.filter(Boolean).length, unbacked: 0, open: 0 },
        ),
        whole,
        f.level === b.floors.length - 1,
      );
    }
  }
}

const QUAD_UV: [number, number][] = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 1],
];
const TRIANGLES = [0, 1, 2, 0, 2, 3];

/** The triangles of the city, `CITY_STRIDE` floats per vertex. Each vertex
 * carries its place (building, record, district, storey), its look (surface,
 * scenarios, proven, unbacked), the colour of its record's storey, the size
 * of its face and its record's drift, so selection and windows are decided in
 * the shader. In a count lens a proven count of −1 says every window wears
 * the storey's colour, its record's lens colour. The geometry is the same at every zoom; only `tintOf` and
 * `wholeOf`, the building's one colour at "Areas", follow the theme. */

export function meshOf(
  world: World,
  tintOf: (f: Floor3D) => Rgb = () => NO_TINT,
  wholeOf: (b: Building3D) => Rgb = () => NO_TINT,
): Float32Array {
  const out: number[] = [];
  walk(world, tintOf, wholeOf, (q, n, place, look, tint, size, drift, whole) => {
    for (const i of TRIANGLES)
      out.push(...q[i], ...n, ...QUAD_UV[i], ...place, ...look, ...tint, ...size, drift, ...whole);
  });
  return new Float32Array(out);
}

/** The colour of a record's storey: the share of its scenarios with a test,
 * from the warning colour to the good one in OKLCH (`cityMix`), the planning
 * wash for a planned record, the storey colour in a count lens. Its facade is
 * grey nearer than "Areas"; this colour counts towards its building's one
 * colour there (`medianTint`), and in a count lens its windows wear it. */

export function planTint(p: Palette, f: Floor3D): Rgb {
  if (f.lensColour != null) return p.storeys[f.lensColour] ?? p.rest;
  if (f.kind === "planned") return p.planWash;
  const share = testedShare(f.feature.proven, f.feature.scenarios);
  if (share == null) return p.faint;
  return cityMix(p.warn, p.ok, share);
}

/** Windows on the screen ----------------------------------------------------------------------- */

/** The four sides of a building, with the direction their windows run along. */
const SIDES: {
  normal: Vec3;
  start: (b: Building3D) => [number, number];
  along: [number, number];
}[] = [
  { normal: [0, 0, 1], start: (b) => [b.x0, b.z1], along: [1, 0] },
  { normal: [0, 0, -1], start: (b) => [b.x1, b.z0], along: [-1, 0] },
  { normal: [1, 0, 0], start: (b) => [b.x1, b.z1], along: [0, -1] },
  { normal: [-1, 0, 0], start: (b) => [b.x0, b.z0], along: [0, 1] },
];

export type WindowSpot = { state: ScenarioState; point: Vec3; visible: boolean };

/** The centres of a storey's windows on the side that faces the camera most,
 * in drawn order, each with whether nothing else stands in front of it. */

export function windowSpots(world: World, c: Camera, floor: number): WindowSpot[] {
  const f = world.floors[floor];
  // A tower has no windows.
  if (f.tower) return [];
  const b = world.buildings[f.building];
  const eye = eyeOf(c);
  const y = PLAN_FLOOR + (f.level + (WINDOW.bottom + WINDOW.top) / 2) * STOREY_HEIGHT;
  const centre: Vec3 = [b.cx, y, b.cz];
  const toEye: Vec3 = [eye[0] - centre[0], eye[1] - centre[1], eye[2] - centre[2]];
  const side = [...SIDES].sort((p, q) => dot(q.normal, toEye) - dot(p.normal, toEye))[0];
  const [sx, sz] = side.start(b);
  const length = side.along[0] ? b.x1 - b.x0 : b.z1 - b.z0;
  const drawn = drawnWindows(f.windows);
  const lift = 0.002;
  const row = windowRow(drawn.length, length);
  return drawn.map((state, i) => {
    const u = row.start + i * row.step + row.width / 2;
    const point: Vec3 = [
      sx + side.along[0] * u + side.normal[0] * lift,
      y,
      sz + side.along[1] * u + side.normal[2] * lift,
    ];
    const dir = unit([point[0] - eye[0], point[1] - eye[1], point[2] - eye[2]]);
    const ray = { origin: eye, dir };
    const own = hitBox(ray, [b.x0, PLATE, b.z0], [b.x1, b.top, b.z1]);
    let visible = own !== null && dot(side.normal, toEye) > 0;
    if (visible) {
      for (const o of world.buildings) {
        if (o.index === b.index || !o.floors.length) continue;
        const t = hitBox(ray, [o.x0, PLATE, o.z0], [o.x1, o.top, o.z1]);
        if (t !== null && t < (own as number) - 1e-6) {
          visible = false;
          break;
        }
      }
    }
    return { state, point, visible };
  });
}

/** The middle of each storey of a tower on the side that faces the camera
 * most, bottom to top, each with whether nothing else stands in front of
 * it: where a reader points at a scenario. */

export function storeySpots(
  world: World,
  c: Camera,
  floor: number,
): { storey: number; point: Vec3; visible: boolean }[] {
  const f = world.floors[floor];
  if (!f.tower) return [];
  const t = f.tower;
  const eye = eyeOf(c);
  const [lo, hi] = floorBox(world, floor);
  const centre: Vec3 = [(t.x0 + t.x1) / 2, 0, (t.z0 + t.z1) / 2];
  const toEye: Vec3 = [eye[0] - centre[0], 0, eye[2] - centre[2]];
  // The face across the larger of the two ground axes towards the eye.
  const alongX = Math.abs(toEye[0]) >= Math.abs(toEye[2]);
  const lift = 0.002;
  const count = Math.min(towerStoreys(f.feature), f.feature.scenarioIds?.length ?? 1);
  return Array.from({ length: count }, (_, storey) => {
    const y = PLAN_FLOOR + (storey + 0.5) * TOWER_STOREY;
    const point: Vec3 = alongX
      ? [toEye[0] > 0 ? hi[0] + lift : lo[0] - lift, y, centre[2]]
      : [centre[0], y, toEye[2] > 0 ? hi[2] + lift : lo[2] - lift];
    const dir = unit([point[0] - eye[0], point[1] - eye[1], point[2] - eye[2]]);
    const ray = { origin: eye, dir };
    const own = hitBox(ray, lo, hi);
    const far = Math.hypot(point[0] - eye[0], point[1] - eye[1], point[2] - eye[2]);
    // Seen: the ray meets the tower first at this point, not at another side.
    const visible =
      own !== null &&
      Math.abs(own - far) < 0.01 &&
      !world.floors.some((o) => {
        if (o.index === floor) return false;
        const [a, b] = floorBox(world, o.index);
        const hit = hitBox(ray, a, b);
        return hit !== null && hit < own - 1e-6;
      });
    return { storey, point, visible };
  });
}

/** Colours ------------------------------------------------------------------------------------- */

export type Rgb = [number, number, number];

/** A CSS colour as 0..1 floats; a translucent one is laid over `under`. Reads
 * the forms a computed custom property of the design system takes: hex (3, 4,
 * 6 or 8 digits), rgb()/rgba(), oklch() (the roles), color(srgb …) and
 * color-mix() of those (Atlas's own derived colours); null for anything else.
 * A colour outside sRGB is clipped as the browser clips it. */

export function parseColour(text: string, under: Rgb = [0, 0, 0]): Rgb | null {
  const c = readRgba(text.trim());
  if (!c) return null;
  const [r, g, b, a] = c;
  return [r, g, b].map((v, i) => v * a + under[i] * (1 - a)) as Rgb;
}

type Rgba = [number, number, number, number];

/** A number, a percentage of `whole`, or `none` (0). */
function numberOf(part: string, whole = 1): number {
  if (part === "none") return 0;
  return part.endsWith("%") ? (parseFloat(part) / 100) * whole : parseFloat(part);
}

/** The channels and alpha of a function's arguments: `a b c / d` or `a, b, c, d`. */
function argsOf(body: string): { channels: string[]; alpha: string | undefined } {
  const [main, slash] = body.split("/");
  const channels = main.split(/[\s,]+/).filter(Boolean);
  const alpha = slash?.trim() || (channels.length === 4 ? channels.pop() : undefined);
  return { channels, alpha };
}

/** The parts of a comma list outside parentheses. */
function splitTop(body: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < body.length; i++) {
    if (body[i] === "(") depth++;
    else if (body[i] === ")") depth--;
    else if (body[i] === "," && depth === 0) {
      parts.push(body.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(body.slice(start).trim());
  return parts;
}

function readRgba(s: string): Rgba | null {
  if (s === "transparent") return [0, 0, 0, 0];
  const hex = /^#([0-9a-f]{3,8})$/i.exec(s);
  if (hex) {
    const h = hex[1];
    let v: number[] = [];
    if (h.length === 3 || h.length === 4) v = [...h].map((ch) => parseInt(ch + ch, 16) / 255);
    else if (h.length === 6 || h.length === 8)
      v = (h.match(/../g) ?? []).map((pair) => parseInt(pair, 16) / 255);
    else return null;
    return [v[0], v[1], v[2], v[3] ?? 1];
  }
  const fn = /^([a-z-]+)\((.*)\)$/i.exec(s);
  if (!fn) return null;
  const name = fn[1].toLowerCase();
  const body = fn[2].trim();
  let out: Rgba | null = null;
  if (name === "rgb" || name === "rgba") {
    const { channels, alpha } = argsOf(body);
    if (channels.length < 3) return null;
    out = [
      numberOf(channels[0], 255) / 255,
      numberOf(channels[1], 255) / 255,
      numberOf(channels[2], 255) / 255,
      alpha === undefined ? 1 : numberOf(alpha),
    ];
  } else if (name === "oklch") {
    const { channels, alpha } = argsOf(body);
    if (channels.length < 3) return null;
    const [r, g, b] = rgbOf([
      numberOf(channels[0]),
      numberOf(channels[1], 0.4),
      numberOf(channels[2]),
    ]);
    out = [r, g, b, alpha === undefined ? 1 : numberOf(alpha)];
  } else if (name === "color") {
    const m = /^srgb\s+(.*)$/i.exec(body);
    if (!m) return null;
    const { channels, alpha } = argsOf(m[1]);
    if (channels.length < 3) return null;
    out = [
      numberOf(channels[0]),
      numberOf(channels[1]),
      numberOf(channels[2]),
      alpha === undefined ? 1 : numberOf(alpha),
    ];
  } else if (name === "color-mix") {
    out = mixOf(body);
  }
  return out && out.every((n) => Number.isFinite(n)) ? out : null;
}

/** `color-mix(in <space>, A [p%], B [q%])`, mixed in OKLab, OKLCH or sRGB. */
function mixOf(body: string): Rgba | null {
  const [space, ...rest] = splitTop(body);
  const inSpace = /^in\s+(oklab|oklch|srgb)\b/i.exec(space)?.[1]?.toLowerCase();
  if (!inSpace || rest.length !== 2) return null;
  const side = (part: string) => {
    const m = /^(.*?)(?:\s+([0-9.]+)%)?$/.exec(part)!;
    return { colour: readRgba(m[1].trim()), share: m[2] === undefined ? null : +m[2] / 100 };
  };
  const a = side(rest[0]);
  const b = side(rest[1]);
  if (!a.colour || !b.colour) return null;
  const pa = a.share ?? (b.share === null ? 0.5 : 1 - b.share);
  const pb = b.share ?? 1 - pa;
  const sum = pa + pb;
  if (sum <= 0) return null;
  const k = pb / sum;
  // Premultiplied, as CSS mixes: a transparent side lends no colour, only its alpha.
  const alpha = a.colour[3] * (1 - k) + b.colour[3] * k;
  const pre = (c: Rgba) => [c[0] * c[3], c[1] * c[3], c[2] * c[3]] as Rgb;
  let rgb: Rgb;
  if (inSpace === "srgb" || a.colour[3] < 1 || b.colour[3] < 1) {
    const [x, y] = [pre(a.colour), pre(b.colour)];
    rgb = [0, 1, 2].map((i) => (alpha > 0 ? (x[i] * (1 - k) + y[i] * k) / alpha : 0)) as Rgb;
  } else if (inSpace === "oklab") {
    const lab = (c: Rgba) => {
      const [l, ch, h] = oklchOf([c[0], c[1], c[2]]);
      const rad = (h * Math.PI) / 180;
      return [l, ch * Math.cos(rad), ch * Math.sin(rad)];
    };
    const [x, y] = [lab(a.colour), lab(b.colour)];
    const [l, aa, bb] = [0, 1, 2].map((i) => x[i] + (y[i] - x[i]) * k);
    rgb = rgbOf([l, Math.hypot(aa, bb), ((Math.atan2(bb, aa) * 180) / Math.PI + 360) % 360]);
  } else {
    const [l0, c0, h0] = oklchOf([a.colour[0], a.colour[1], a.colour[2]]);
    const [l1, c1, h1] = oklchOf([b.colour[0], b.colour[1], b.colour[2]]);
    // The shorter way round the hue circle; a grey side takes the other's hue.
    const ha = c0 < 1e-4 ? h1 : h0;
    const hb = c1 < 1e-4 ? h0 : h1;
    let dh = hb - ha;
    if (dh > 180) dh -= 360;
    if (dh < -180) dh += 360;
    rgb = rgbOf([l0 + (l1 - l0) * k, c0 + (c1 - c0) * k, (ha + dh * k + 360) % 360]);
  }
  return [rgb[0], rgb[1], rgb[2], alpha];
}

export type Palette = {
  bg: Rgb;
  ground: Rgb;
  dot: Rgb;
  plate: Rgb;
  kerb: Rgb;
  body: Rgb;
  ok: Rgb;
  plan: Rgb;
  warn: Rgb;
  signal: Rgb;
  rest: Rgb;
  storeys: Rgb[];
  /** The plan's own colours: its plates, blocks and lines, the page behind
   * its towers, its ink, and the wash of a planned record. */
  surface: Rgb;
  raised: Rgb;
  line: Rgb;
  lineStrong: Rgb;
  paper: Rgb;
  ink: Rgb;
  faint: Rgb;
  planWash: Rgb;
  /** The plan's colour of an area's name. */
  ink2: Rgb;
  /** The neutral grey of a storey's facade, nearer than "Areas". */
  facade: Rgb;
};

const mixRgb = (a: Rgb, b: Rgb, k: number): Rgb =>
  [0, 1, 2].map((i) => a[i] + (b[i] - a[i]) * k) as Rgb;

/** The scene's colours from the FACET tokens of the surrounding theme, so the
 * city follows every theme and mode. `token` returns a custom property's text;
 * `dark` is whether the dark mode is on (`data-t-mode="dark"`), the same
 * switch the plan's CSS follows. */

export function paletteOf(token: (name: string) => string, dark = false): Palette {
  const grey: Rgb = [0.5, 0.5, 0.5];
  const bg = parseColour(token("--t-bg-sunken")) ?? [0.06, 0.07, 0.1];
  const read = (name: string, under: Rgb = bg) => parseColour(token(name), under) ?? grey;
  const surface = read("--t-bg-surface");
  const float = read("--t-bg-float");
  const sunken = read("--t-bg-sunken");
  const body = dark ? float : surface;
  return {
    bg,
    ground: dark ? mixRgb(bg, surface, 0.35) : mixRgb(bg, sunken, 0.5),
    dot: read("--t-border-strong", bg),
    plate: dark ? mixRgb(surface, float, 0.5) : surface,
    kerb: read("--t-border-strong"),
    body,
    // The city's own good and warning colours: the theme's, darker in the
    // dark theme (cityColour.ts), as the plan's --atlas-city-ok and --atlas-city-warn.
    ok: cityTone(read("--t-intent-ok"), dark),
    plan: read("--t-intent-plan"),
    warn: cityTone(read("--t-intent-warn"), dark),
    signal: read("--t-intent-signal"),
    rest: read("--t-fg-muted"),
    storeys: STOREY_COLOURS.map((name) => read(name)),
    surface,
    raised: read("--t-bg-raised"),
    line: read("--t-border-default", surface),
    lineStrong: read("--t-border-strong", surface),
    paper: read("--t-bg-ground"),
    ink: read("--t-fg-default"),
    faint: read("--t-fg-faint"),
    planWash: read("--t-intent-plan-wash", surface),
    ink2: read("--t-fg-secondary"),
    facade: cityFacade(body, read("--t-fg-faint"), dark),
  };
}

/** The colour a window of this state is drawn in, as 0..255 channels. */
export function windowColour(p: Palette, state: ScenarioState): [number, number, number] {
  const c = state === "proven" ? p.ok : state === "unbacked" ? p.rest : p.warn;
  return c.map((v) => Math.round(v * 255)) as [number, number, number];
}

/** Pins ---------------------------------------------------------------------------------------- */

/** The layout of the city's own controls, as far as the pins need it: the
 * mode switch at the top left, the levels pushed below it on a phone, and
 * the size of the row at the foot on the right (Reset, the compass and the
 * map's controls), as the page measured it. */
export type ControlsLayout = {
  mode?: boolean;
  stacked?: boolean;
  foot?: { w: number; h: number };
};

/** The row at the foot as wide and tall as with English labels, with room
 * to spare; measured on the page it is taken as it is. */
const FOOT_ROW = { w: 200, h: 205 };

/** Where the city's controls stand over a `w` × `h` view, in CSS pixels, with
 * a margin: at the foot on the right the map's controls, a column, with the
 * compass and Reset in a row to their left; at the top right the levels, at
 * the top left the mode switch. */
export function controlBoxes(w: number, h: number, layout: ControlsLayout = {}): Box[] {
  const foot = layout.foot?.w && layout.foot.h ? layout.foot : null;
  // The row and the column stand 10 pixels in from the corner.
  const row = foot ? Math.max(FOOT_ROW.w, foot.w + 16) : FOOT_ROW.w;
  const column = foot ? Math.max(FOOT_ROW.h, foot.h + 16) : FOOT_ROW.h;
  return [
    { x0: Math.max(0, w - 70), x1: w, y0: Math.max(0, h - 10 - column), y1: h },
    { x0: Math.max(0, w - 10 - row), x1: w, y0: Math.max(0, h - 60), y1: h },
    { x0: Math.max(0, w - 340), x1: w, y0: 0, y1: layout.stacked ? 106 : 64 },
    ...(layout.mode ? [{ x0: 0, x1: Math.min(w, 220), y0: 0, y1: 64 }] : []),
  ];
}

/** Where a pin stands on the screen: `x`, `y` is the middle of its roof. */

export type Spot = { index: number; x: number; y: number };

/** The middle of a building's roof, where its pin stands. */
export function roofOf(b: Building3D, world?: World): Vec3 {
  // In Towers mode the building is the room its towers take, mostly air: a
  // pin stands on the roof of its tallest tower.
  if (world?.mode === "towers" && b.floors.length) {
    const tallest = b.floors
      .map((fi) => world.floors[fi].tower!)
      .reduce((best, t) => (t.top > best.top ? t : best));
    return [(tallest.x0 + tallest.x1) / 2, tallest.top + 0.01, (tallest.z0 + tallest.z1) / 2];
  }
  return [b.cx, b.top + 0.01, b.cz];
}

/** Where the pins stand when the city names its capabilities on the roofs
 * instead of beside their blocks. A pin stands on the middle of its
 * building's roof (`roofOf`), so it moves with the city. A pin is never moved
 * aside to make room: where it would cover another pin or the
 * map's controls, or where its roof is hidden behind another building, it is
 * left out.
 *
 * Which buildings carry a pin depends on the camera's distance and turn, never
 * on where the view is centred, so panning neither adds nor removes a pin
 * inside the picture. A building gets a pin once its block is about as
 * wide on the screen as its title; the chosen building always has one.
 * Districts are named beside their plates in every style, see `names3d.ts`. */

// @facet: registry/coverage/product-city
// @facet-role: related
export function pinsOf(
  world: World,
  c: Camera,
  farAt: number,
  w: number,
  h: number,
  chosen: number,
  /** The city's own controls beyond the levels (`ControlsLayout`). */
  layout: ControlsLayout = {},
): Spot[] {
  if (levelOf(c.dist, farAt) === "far") return [];
  const m = viewProjection(c, w / h);
  const { back, right: side, eye } = axesOf(c);
  /** Pixels per world unit at the distance of the camera's target. */
  const scale = h / (2 * c.dist * Math.tan(VIEW.half));
  const controls = controlBoxes(w, h, layout);
  const taken: Box[] = [];
  // A pin that would reach past the canvas is left out rather than cut.
  const fits = (box: Box) =>
    box.x0 >= 0 &&
    box.x1 <= w &&
    box.y0 >= 0 &&
    box.y1 <= h - 6 &&
    !controls.some((control) => overlaps(control, box)) &&
    !taken.some((t) => overlaps(t, box));
  // Front to back. The depth along the view does not change when the camera
  // pans or zooms, so neither does which of two covering pins stays.
  const depth = (x: number, z: number) => -(x * back[0] + z * back[2]);
  /** Whether another building's storey stands between the eye and this point of it. */
  const hidden = (b: Building3D, point: Vec3) => {
    const to: Vec3 = [point[0] - eye[0], point[1] - eye[1], point[2] - eye[2]];
    const far = Math.hypot(to[0], to[1], to[2]);
    const ray = { origin: eye, dir: unit(to) };
    return world.floors.some((f) => {
      if (f.building === b.index) return false;
      const [lo, hi] = floorBox(world, f.index);
      const t = hitBox(ray, lo, hi);
      return t !== null && t < far - 1e-6;
    });
  };
  const pins: Spot[] = [];
  world.buildings
    .filter((b) => b.floors.length)
    .sort(
      (a, b) =>
        Number(b.index === chosen) - Number(a.index === chosen) ||
        depth(a.cx, a.cz) - depth(b.cx, b.cz) ||
        a.index - b.index,
    )
    .forEach((b) => {
      const mine = b.index === chosen;
      // The block's width inside its margin, as seen at the distance of the
      // camera's target, not where it happens to stand: in perspective a
      // building grows towards the front of the view, and panning would then
      // name it.
      const inset = 2 * BLOCK_MARGIN * PLAN_SCALE;
      const { lot } = b;
      const across =
        ((lot.x1 - lot.x0 - inset) * Math.abs(side[0]) +
          (lot.z1 - lot.z0 - inset) * Math.abs(side[2])) *
        scale;
      if (!mine && across < titleWidth(b.title) * NAME_FITS) return;
      const roof = roofOf(b, world);
      const r = project(m, roof, w, h);
      if (!r || !Number.isFinite(r[0]) || !Number.isFinite(r[1])) return;
      if (r[0] < 0 || r[0] > w || r[1] < 0 || r[1] > h) return;
      const x = Math.round(r[0]);
      const y = Math.round(r[1]);
      const box = pinBox(x, y, b.title.length + 10);
      if (!mine && (!fits(box) || hidden(b, roof))) return;
      taken.push(box);
      pins.push({ index: b.index, x, y });
    });
  return pins;
}

/** The height of one line of a pin's name on the screen, in pixels. */
const NAME_LINE = 24;
/** The widest a pin's name is drawn, in pixels; a longer one wraps to a second line. */
const NAME_WIDTH = 200;
/** How wide a block must be on the screen, as a share of its title's
 * width, before its building gets a pin. */

export const NAME_FITS = 1;

/** The width a title takes on the screen, about 7 px per character plus padding. */
function titleWidth(title: string) {
  return Math.min(NAME_WIDTH, title.length * 7 + 18);
}

export type Box = { x0: number; x1: number; y0: number; y1: number };

/** How far a pin's name stands above the roof it names, in pixels. */
export const PIN_STEM = 28;

/** The room a pin's name takes: centred over its roof point, above a stem,
 * about 7 px per character plus padding, at most 200 px wide and then two
 * lines high, as the pin is drawn. */

export function pinBox(x: number, roof: number, chars: number): Box {
  const want = chars * 7 + 18;
  const width = Math.min(NAME_WIDTH, want);
  const height = NAME_LINE * (want > NAME_WIDTH ? 2 : 1) + 6;
  return { x0: x - width / 2, x1: x + width / 2, y0: roof - PIN_STEM - height, y1: roof };
}

const overlaps = (a: Box, b: Box) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

/** The storey a test can find again: the running record whose windows show the
 * most different states, then the one with about six windows, wide enough to
 * read each. Null when no record has a scenario. */

export function probeFloor(world: World): number | null {
  let best: { i: number; kinds: number; off: number } | null = null;
  for (const f of world.floors) {
    if (!f.windows.length || f.kind !== "active") continue;
    const kinds = new Set(f.windows).size;
    const off = Math.abs(f.windows.length - 6);
    if (!best || kinds > best.kinds || (kinds === best.kinds && off < best.off))
      best = { i: f.index, kinds, off };
  }
  return best ? best.i : null;
}
