/** The names of the 3D product city, placed as the flat plan places them, as
 * pure data and math. An area's name stands below the front edge of its
 * plate, a capability's name below the front edge of its block, both turned
 * along that edge and as large as the plan draws them at the same zoom. The
 * front edge is the edge that faces the camera, read from left to right, so
 * no name is ever upside down or mirrored; from the plan's own angle it is
 * the edge the plan writes on. The renderer draws them into the city's own
 * frame, tested against its depth as if written on the ground, so a building
 * in front covers a name or part of it (`nameLayer3d.ts`); the component
 * keeps an invisible text over each name that is seen, for links and focus
 * (`City3D.tsx`). */

import { wrapLabel } from "./city";
import {
  NAME_HEIGHT,
  PLAN_SCALE,
  VIEW,
  floorBox,
  hitBox,
  project,
  rayAt,
  type Camera,
  type Rect3D,
  type Vec3,
  type World,
} from "./scene3d";

/** An area's name, a capability's name, or in Towers mode a record's name
 * at the foot of its tower. */
export type NameKind = "area" | "capability" | "record";

/** Drawing units of the plan per unit of its layout (`UNIT` of the plan). */
export const PLAN_UNIT = 16;

/** As the plan draws each kind of name, in its drawing units: the size of the
 * type, how far along the edge the name starts (layout units), how far below
 * the edge it stands, and the height of a further line. */
export const PLAN_TYPE: Record<
  NameKind,
  { size: number; inset: number; below: number; line: number }
> = {
  area: { size: 15, inset: 0.6, below: 20, line: 18 },
  capability: { size: 9, inset: 0.3, below: 11, line: 10 },
  // As large as a capability's name; its top just clears the tower's edge.
  record: { size: 9, inset: 0, below: 9.2, line: 10 },
};

/** Below this size on the screen, in pixels, a name is left out rather than
 * drawn too small to read. */
export const LEAST_PX: Record<NameKind, number> = { area: 7, capability: 5, record: 6 };

/** Names grow with the zoom as in the plan, up to this many times their size
 * in the plan's drawing units; closer in, the city grows and its names stay. */
export const MOST_SCALE = 2.5;

/** The side of every plate that names are written along: the one whose
 * outward normal points most towards the camera. `along` is the direction
 * the letters run in, the perpendicular of the normal that agrees with the
 * camera's right. It depends only on the camera's turn, so all names agree
 * and panning or zooming never flips one. */
export type Side = { normal: [number, number]; along: [number, number] };

const SIDES: [number, number][] = [
  [0, 1],
  [1, 0],
  [0, -1],
  [-1, 0],
];

export function frontSide(yaw: number): Side {
  // The eye stands from the target in the direction (sin yaw, cos yaw).
  const view = [Math.sin(yaw), Math.cos(yaw)];
  let best = SIDES[0];
  let most = -Infinity;
  // On a tie the first side wins: from the plan's angle that is the edge the
  // plan writes on.
  for (const s of SIDES) {
    const d = s[0] * view[0] + s[1] * view[1];
    if (d > most + 1e-9) {
      most = d;
      best = s;
    }
  }
  return { normal: best, along: [best[1], -best[0]] };
}

/** The edge of `r` on `side`: the point where it starts, as read along it, and its length. */
export function edgeOf(r: Rect3D, side: Side): { start: [number, number]; length: number } {
  const cx = (r.x0 + r.x1) / 2;
  const cz = (r.z0 + r.z1) / 2;
  const hx = (r.x1 - r.x0) / 2;
  const hz = (r.z1 - r.z0) / 2;
  const [nx, nz] = side.normal;
  const [ax, az] = side.along;
  const half = Math.abs(ax) * hx + Math.abs(az) * hz;
  const mid = [cx + nx * hx, cz + nz * hz];
  return { start: [mid[0] - ax * half, mid[1] - az * half], length: half * 2 };
}

/** A name where it stands on the screen: its first line starts at `x`, `y`
 * (the baseline, in CSS pixels), runs at `angle` degrees, in type `scale`
 * times the plan's drawing units. */
export type ScreenName = {
  kind: NameKind;
  place: "district" | "building" | "floor";
  /** Index into `World.districts`, `World.buildings` or `World.floors`. */
  index: number;
  /** The whole name, broken into lines as the plan breaks it. */
  lines: string[];
  full: string;
  x: number;
  y: number;
  angle: number;
  scale: number;
  /** A record's name drawn whether it fits its cell or not, at full size:
   * the hovered or the chosen tower's. */
  featured?: boolean;
  /** A featured name's place in `NameOptions.featured`: the hovered tower's
   * (0) wins over the chosen one's (1) where the two would overlap. */
  featuredOrder?: number;
};

export type NameOptions = {
  /** Whether capabilities are named, besides the areas. */
  capabilities: boolean;
  /** Whether, in Towers mode, each tower is named with its record. */
  records?: boolean;
  /** How wide the renderer draws a line, to fit a record's name to its cell. */
  measure?: Measure;
  /** The towers, by floor, whose record's name is drawn even where it does
   * not fit its cell: the hovered and the chosen one, in that order. */
  featured?: number[];
  /** Whether every record's name that fits its cell is drawn, however small
   * that makes it, as at "Records"; else one too small to read is left out. */
  everyFitted?: boolean;
  /** Whether towers whose cell lies off the view are passed over before
   * their names are fitted (the default); off only to check that this loses
   * no name the view shows. */
  cull?: boolean;
  /** Whether a place is named at all, for names shown only on hover. */
  shown?: (place: "district" | "building" | "floor", index: number) => boolean;
};

/** The room a record's name has at the foot of its tower, in drawing units
 * of the plan: across, its tower's cell; in depth, the gap from the tower's
 * front edge to the next tower's cell. */
export function recordRoom(tower: { x0: number; x1: number; cell: number }) {
  const side = tower.x1 - tower.x0;
  const units = (world: number) => (world / PLAN_SCALE) * PLAN_UNIT;
  return { width: units(tower.cell), depth: units(tower.cell - side) };
}

/** How deep a record's name of `lines` lines reaches below its tower's edge,
 * in drawing units at its plan size. */
function recordDepth(lines: number): number {
  const type = PLAN_TYPE.record;
  return type.below + type.size * DESCENT + (lines - 1) * type.line;
}

/** The ways a record's name can be set: on one line, and broken at the
 * space that leaves the wider line shortest. */
function recordLines(full: string, measure: Measure): string[][] {
  const words = full.split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const options: string[][] = [[words.join(" ")]];
  let best: string[] | null = null;
  for (let i = 1; i < words.length; i += 1) {
    const two = [words.slice(0, i).join(" "), words.slice(i).join(" ")];
    const wide = Math.max(...two.map((l) => measure(l, "record")));
    if (!best || wide < Math.max(...best.map((l) => measure(l, "record")))) best = two;
  }
  if (best) options.push(best);
  return options;
}

/** How a record's name fits its tower's cell: its lines, the share of its
 * plan size it is drawn at, and how wide it is at that size (drawing units). */
export type RecordFit = { lines: string[]; share: number; width: number };

/** The least share of its plan size a record's name is drawn at: smaller,
 * it would no longer read as a name among the others. */
export const RECORD_LEAST_SHARE = 0.35;

/** A record's name fitted to the room at the foot of its tower: on one line,
 * or broken at a space into two, at its plan size or as much smaller as the
 * cell asks for, whichever is larger. A name that would need to shrink below
 * `RECORD_LEAST_SHARE` is left out rather than cut or crowded. */

// @facet: registry/coverage/city-modes
export function recordFit(
  full: string,
  room: { width: number; depth: number },
  measure: Measure = estimate,
): RecordFit | null {
  let out: RecordFit | null = null;
  for (const lines of recordLines(full, measure)) {
    const wide = Math.max(...lines.map((l) => measure(l, "record")));
    const deep = recordDepth(lines.length);
    const share = Math.min(1, room.width / wide, room.depth / deep);
    if (share >= RECORD_LEAST_SHARE && (!out || share > out.share + 1e-9))
      out = { lines, share, width: wide * share };
  }
  return out;
}

/** A record's name at its plan size, set as narrow as it goes on one line or
 * two, whatever room its cell has. */
function wholeFit(full: string, measure: Measure): RecordFit | null {
  let out: RecordFit | null = null;
  for (const lines of recordLines(full, measure)) {
    const width = Math.max(...lines.map((l) => measure(l, "record")));
    if (!out || width < out.width) out = { lines, share: 1, width };
  }
  return out;
}

/** Whether any of a tower's cell, where its name lies, can reach the view:
 * the rectangle around its ground corners, widened by as far as its name
 * may reach, meets the view widened by the margin a name's first line may
 * lie outside it, and above by how far a name stands below its edge at the
 * most. A corner behind the camera counts
 * as near. */
function cellNearView(
  t: { x0: number; x1: number; z0: number; z1: number; cell: number },
  matrix: Float32Array,
  w: number,
  h: number,
): boolean {
  const cx = (t.x0 + t.x1) / 2;
  const cz = (t.z0 + t.z1) / 2;
  // As far as a fitted name may reach: from the left corner of the front
  // edge, at most a cell along it, which reaches past the middle by a cell
  // less half the tower's side.
  const r = t.cell - Math.max(t.x1 - t.x0, t.z1 - t.z0) / 2;
  const box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const x of [cx - r, cx + r])
    for (const z of [cz - r, cz + r]) {
      const q = project(matrix, [x, 0, z], w, h);
      if (!q) return true;
      box.x0 = Math.min(box.x0, q[0]);
      box.y0 = Math.min(box.y0, q[1]);
      box.x1 = Math.max(box.x1, q[0]);
      box.y1 = Math.max(box.y1, q[1]);
    }
  const below = Math.max(...Object.values(PLAN_TYPE).map((p) => p.below)) * MOST_SCALE;
  return box.x1 >= -40 && box.x0 <= w + 40 && box.y1 >= -40 - below && box.y0 <= h + 40;
}

/** Fitted names per world and measure, by tower: a name is fitted once, not
 * on every frame. */
const fits = new WeakMap<World, WeakMap<Measure, Map<string, RecordFit | null>>>();

function fitOf(
  world: World,
  index: number,
  full: string,
  tower: { x0: number; x1: number; cell: number },
  measure: Measure,
): RecordFit | null {
  let byMeasure = fits.get(world);
  if (!byMeasure) fits.set(world, (byMeasure = new WeakMap()));
  let cache = byMeasure.get(measure);
  if (!cache) byMeasure.set(measure, (cache = new Map()));
  const key = `${index}\n${full}\n${tower.cell}\n${tower.x1 - tower.x0}`;
  if (!cache.has(key)) cache.set(key, recordFit(full, recordRoom(tower), measure));
  return cache.get(key)!;
}

/** Where every name stands on a `w` × `h` view through the camera `c` with the
 * matrix `matrix`. A name whose start lies outside the view, or that would be
 * smaller than `LEAST_PX`, is left out. Which names are left out for their
 * size depends only on the zoom and the turn, so panning neither adds nor
 * removes one inside the view. */

// @facet: registry/coverage/product-city
// @facet-role: related
export function namesOnScreen(
  world: World,
  c: Camera,
  matrix: Float32Array,
  w: number,
  h: number,
  options: NameOptions,
): ScreenName[] {
  const side = frontSide(c.yaw);
  const out: ScreenName[] = [];
  // Whether a name is large enough to read is decided at the distance of the
  // camera's target, not where the name happens to stand: in perspective a
  // name grows towards the front of the view, and panning would then add it.
  const reading = Math.min(
    MOST_SCALE,
    ((h / (2 * c.dist * Math.tan(VIEW.half))) * PLAN_SCALE) / PLAN_UNIT,
  );
  const place = (
    kind: NameKind,
    where: "district" | "building" | "floor",
    index: number,
    rect: Rect3D,
    full: string,
    fit?: RecordFit,
    featured = false,
    featuredOrder = 0,
  ) => {
    if (options.shown && !options.shown(where, index)) return;
    const type = PLAN_TYPE[kind];
    const edge = edgeOf(rect, side);
    const [ax, az] = side.along;
    const at = (k: number): [number, number, number] => [
      edge.start[0] + ax * k,
      0,
      edge.start[1] + az * k,
    ];
    // Every name starts on the ground at its place's front edge, fixed there
    // as the view turns; a record's at the left corner of its tower's
    // foundation.
    const share = fit?.share ?? 1;
    const from = type.inset * PLAN_SCALE;
    const p0 = project(matrix, at(from), w, h);
    const p1 = project(matrix, at(from + PLAN_SCALE), w, h);
    if (!p0 || !p1) return;
    const dx = p1[0] - p0[0];
    const dy = p1[1] - p0[1];
    // Pixels per unit of the plan's layout, at this name, as the plan's
    // drawing units scale with its zoom.
    const scale = Math.min(MOST_SCALE, Math.hypot(dx, dy) / PLAN_UNIT) * share;
    const small = type.size * share * reading < LEAST_PX[kind];
    // A featured name is drawn however small; at "Records" every fitted one.
    if (dx <= 0 || (small && !featured && !(kind === "record" && options.everyFitted))) return;
    const x = p0[0];
    const y = p0[1] + type.below * scale;
    // Left out only where all of its first line, start to end, lies off the
    // view: a wide name near an edge keeps the part that shows.
    const along = fit ? ((fit.width / share) * scale) / Math.hypot(dx, dy) : 0;
    const ex = x + dx * along;
    const ey = y + dy * along;
    const off = (a: number, b: number, most: number) =>
      Math.max(a, b) < -40 || Math.min(a, b) > most + 40;
    if (off(x, ex, w) || off(y, ey, h)) return;
    const lines =
      fit?.lines ??
      (kind === "capability"
        ? wrapLabel(full, ((edge.length / PLAN_SCALE) * PLAN_UNIT) / 5.6)
        : [full]);
    out.push({
      kind,
      place: where,
      index,
      lines,
      full,
      x: Math.round(x * 10) / 10,
      y: Math.round(y * 10) / 10,
      angle: Math.round(((Math.atan2(dy, dx) * 180) / Math.PI) * 10) / 10,
      scale: Math.round(scale * 1000) / 1000,
      ...(featured ? { featured, featuredOrder } : {}),
    });
  };
  if (options.records && world.mode === "towers")
    for (const f of world.floors) {
      if (!f.tower) continue;
      const t = f.tower;
      // The hovered and the chosen tower are named whether their name fits
      // or not; any other only where it fits its cell.
      const featuredOrder = options.featured?.indexOf(f.index) ?? -1;
      const featured = featuredOrder >= 0;
      // A tower whose cell lies wholly off the screen is not fitted at all;
      // a featured name may reach beyond its cell, so its tower always is.
      if (!featured && options.cull !== false && !cellNearView(t, matrix, w, h)) continue;
      const full = f.feature.title || f.feature.slug;
      const measure = options.measure ?? estimate;
      // A featured name is drawn at full size: as fitted where it fits whole,
      // else set as narrow as it goes, reaching beyond its cell.
      const fitted = fitOf(world, f.index, full, t, measure);
      const fit = featured && !(fitted && fitted.share >= 1) ? wholeFit(full, measure) : fitted;
      if (fit) place("record", "floor", f.index, t, full, fit, featured, featuredOrder);
    }
  if (options.capabilities)
    for (const b of world.buildings) place("capability", "building", b.index, b.lot, b.title);
  for (const d of world.districts) place("area", "district", d.index, d, d.title);
  return out;
}

/** Name blocks on the ground --------------------------------------------------------------- */

/** The width of a line of a name in drawing units of the plan, at the plan's
 * type size of its kind. */
export type Measure = (text: string, kind: NameKind) => number;

/** About as wide as a proportional and a monospace font draw a text, for a
 * browser that cannot measure it, in drawing units. */
export function estimate(text: string, kind: NameKind): number {
  return [...text].length * PLAN_TYPE[kind].size * (kind === "area" ? 0.55 : 0.6);
}

/** The halo the plan draws around an area's name, in drawing units: the
 * stroke of the plan's label, half of it outside the letters. */
export const HALO = 4;

/** How far the letters reach above and below their baseline, as a share of
 * the type size. */
const ASCENT = 0.95;
const DESCENT = 0.3;

/** The rectangle a name's lines take, in drawing units from the start of its
 * first baseline (y down), with room for the halo. */
export type Block = { x0: number; y0: number; x1: number; y1: number };

export function blockOf(kind: NameKind, lines: string[], measure: Measure): Block {
  const type = PLAN_TYPE[kind];
  const pad = HALO / 2 + 1;
  const width = Math.max(0, ...lines.map((l) => measure(l, kind)));
  return {
    x0: -pad,
    y0: -type.size * ASCENT - pad,
    x1: width + pad,
    y1: (lines.length - 1) * type.line + type.size * DESCENT + pad,
  };
}

/** A point of a name's block on the screen, in CSS pixels. */
export function onScreen(n: ScreenName, u: number, v: number): [number, number] {
  const a = (n.angle * Math.PI) / 180;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  return [n.x + n.scale * (u * cos - v * sin), n.y + n.scale * (u * sin + v * cos)];
}

/** The view and its camera, as the names need them. */
export type NameView = { c: Camera; matrix: Float32Array; w: number; h: number };

/** Where the ray through a point of the view meets the names' ground, and
 * how far along it, or null where it never does. */
function groundOf(view: NameView, x: number, y: number, height: number) {
  const ray = rayAt(view.c, (x / view.w) * 2 - 1, 1 - (y / view.h) * 2, view.w / view.h);
  if (Math.abs(ray.dir[1]) < 1e-9) return null;
  const t = (height - ray.origin[1]) / ray.dir[1];
  if (!(t > 0)) return null;
  const point: Vec3 = [ray.origin[0] + ray.dir[0] * t, height, ray.origin[2] + ray.dir[2] * t];
  return { ray, t, point };
}

/** The corners of a name's block as the renderer draws them: in clip space,
 * x and y where the plan's text stands on the screen, z the depth the ground
 * has there. The ground is flat, so its depth runs linearly across the
 * screen, and a block drawn this way is covered exactly where something
 * stands in front of the ground. Upper left, upper right, lower right, lower
 * left as read; null when part of the block lies above the horizon. */
export function cornersOf(
  n: ScreenName,
  block: Block,
  view: NameView,
): [number, number, number][] | null {
  const height = NAME_HEIGHT;
  const m = view.matrix;
  const out: [number, number, number][] = [];
  for (const [u, v] of [
    [block.x0, block.y0],
    [block.x1, block.y0],
    [block.x1, block.y1],
    [block.x0, block.y1],
  ]) {
    const [x, y] = onScreen(n, u, v);
    const g = groundOf(view, x, y, height);
    if (!g) return null;
    const p = g.point;
    const z = m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14];
    const q = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15];
    if (q <= 0) return null;
    out.push([(x / view.w) * 2 - 1, 1 - (y / view.h) * 2, Math.max(-1, Math.min(1, z / q))]);
  }
  return out;
}

/** A rectangle on the screen, in CSS pixels. */
export type ScreenRect = { x0: number; y0: number; x1: number; y1: number };

/** Where each record's storey is drawn on the screen: the rectangle around
 * its box's corners, or the whole view when part of it lies behind the
 * camera. Worked out once per frame, so that each name tests only the storeys
 * that can stand in front of it. */
export function floorsOnScreen(
  world: World,
  view: NameView,
): { index: number; rect: ScreenRect }[] {
  const whole = { x0: -Infinity, y0: -Infinity, x1: Infinity, y1: Infinity };
  return world.floors.map((f) => {
    const [lo, hi] = floorBox(world, f.index);
    const rect = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    for (const x of [lo[0], hi[0]])
      for (const y of [lo[1], hi[1]])
        for (const z of [lo[2], hi[2]]) {
          const q = project(view.matrix, [x, y, z], view.w, view.h);
          if (!q) return { index: f.index, rect: whole };
          rect.x0 = Math.min(rect.x0, q[0]);
          rect.y0 = Math.min(rect.y0, q[1]);
          rect.x1 = Math.max(rect.x1, q[0]);
          rect.y1 = Math.max(rect.y1, q[1]);
        }
    return { index: f.index, rect };
  });
}

const overlaps = (a: ScreenRect, b: ScreenRect) =>
  a.x0 <= b.x1 && b.x0 <= a.x1 && a.y0 <= b.y1 && b.y0 <= a.y1;

/** The rectangle around a name's block on the screen. */
function nameRect(n: ScreenName, block: Block): ScreenRect {
  const points = [
    onScreen(n, block.x0, block.y0),
    onScreen(n, block.x1, block.y0),
    onScreen(n, block.x1, block.y1),
    onScreen(n, block.x0, block.y1),
  ];
  return {
    x0: Math.min(...points.map((q) => q[0])),
    y0: Math.min(...points.map((q) => q[1])),
    x1: Math.max(...points.map((q) => q[0])),
    y1: Math.max(...points.map((q) => q[1])),
  };
}

/** The four corners of a name's block on the screen, as read. */
function quadOf(n: ScreenName, block: Block): [number, number][] {
  return [
    onScreen(n, block.x0, block.y0),
    onScreen(n, block.x1, block.y0),
    onScreen(n, block.x1, block.y1),
    onScreen(n, block.x0, block.y1),
  ];
}

/** The rectangle around a quadrilateral on the screen. */
function boxOf(q: [number, number][]): ScreenRect {
  const xs = q.map((p) => p[0]);
  const ys = q.map((p) => p[1]);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

/** Whether two convex quadrilaterals on the screen share any point: no side
 * of either separates them. */
function quadsMeet(a: [number, number][], b: [number, number][]): boolean {
  for (const poly of [a, b])
    for (let i = 0; i < 4; i += 1) {
      const [x0, y0] = poly[i];
      const [x1, y1] = poly[(i + 1) % 4];
      const nx = y1 - y0;
      const ny = x0 - x1;
      const span = (q: [number, number][]) => q.map(([x, y]) => nx * x + ny * y);
      const pa = span(a);
      const pb = span(b);
      if (Math.max(...pa) < Math.min(...pb) || Math.max(...pb) < Math.min(...pa)) return false;
    }
  return true;
}

/** The names with none overlapping another. The hovered and the chosen
 * tower's names come first (the earlier of them where they meet), then the
 * areas and capabilities, which give way only to those two, then the other
 * records' names, of which the earlier keeps its place. */
export function namesApart<T extends { name: ScreenName; block: Block }>(names: T[]): T[] {
  const kept: { entry: T; quad: [number, number][]; box: ScreenRect }[] = [];
  // The hovered tower's name first, then the chosen one's, then areas and
  // capabilities, then every other record's.
  const rank = (n: ScreenName) =>
    n.featured ? -2 + (n.featuredOrder ?? 0) : n.kind === "record" ? 2 : 1;
  const order = [...names].sort((a, b) => rank(a.name) - rank(b.name));
  for (const entry of order) {
    const quad = quadOf(entry.name, entry.block);
    const box = boxOf(quad);
    // An area or a capability gives way to a featured record's name only;
    // any other name to every name already set. The rectangles around them
    // first: most pairs lie far apart.
    const against = rank(entry.name) === 1 ? kept.filter((k) => k.entry.name.featured) : kept;
    if (against.some((k) => overlaps(k.box, box) && quadsMeet(k.quad, quad))) continue;
    kept.push({ entry, quad, box });
  }
  const set = new Set(kept.map((k) => k.entry));
  return names.filter((n) => set.has(n));
}

/** Whether the names' ground can be seen at this point of the view: no storey
 * among `floors` stands in front of it there. */
function groundSeen(
  world: World,
  view: NameView,
  floors: { index: number }[],
  x: number,
  y: number,
): boolean {
  const g = groundOf(view, x, y, NAME_HEIGHT);
  if (!g) return false;
  for (const f of floors) {
    const [lo, hi] = floorBox(world, f.index);
    const t = hitBox(g.ray, lo, hi);
    if (t !== null && t < g.t - 1e-6) return false;
  }
  return true;
}

/** Whether any of a name can be seen: its first line at its start, middle and
 * end, unless a storey stands in front of the ground there. Only a name that
 * can be seen gets its link. Only the storeys whose rectangle on the screen
 * meets the name's are tested (`floorsOnScreen`). */
export function nameSeen(
  world: World,
  n: ScreenName,
  block: Block,
  view: NameView,
  floors = floorsOnScreen(world, view),
): boolean {
  const near = nameRect(n, block);
  const front = floors.filter((f) => overlaps(f.rect, near));
  const v = (-PLAN_TYPE[n.kind].size * ASCENT) / 2;
  const width = block.x1 - block.x0;
  return [0.05, 0.5, 0.95].some((k) => {
    const [x, y] = onScreen(n, block.x0 + width * k, v);
    if (x < 0 || y < 0 || x > view.w || y > view.h) return false;
    return groundSeen(world, view, front, x, y);
  });
}

/** The area name under a point of the view, in CSS pixels: a name drawn
 * there and not covered by a building in front of it. The scene
 * resolves clicks and hovering on names itself, so a building in front of a
 * name takes its own clicks, wheel and drags. */
export function nameAt(
  world: World,
  names: { name: ScreenName; block: Block }[],
  view: NameView,
  x: number,
  y: number,
  floors = floorsOnScreen(world, view),
): ScreenName | null {
  const point = { x0: x, y0: y, x1: x, y1: y };
  for (const { name: n, block } of names) {
    if (n.place !== "district") continue;
    const a = (-n.angle * Math.PI) / 180;
    const dx = (x - n.x) / n.scale;
    const dy = (y - n.y) / n.scale;
    const u = dx * Math.cos(a) - dy * Math.sin(a);
    const v = dx * Math.sin(a) + dy * Math.cos(a);
    if (u < block.x0 || u > block.x1 || v < block.y0 || v > block.y1) continue;
    const front = floors.filter((f) => overlaps(f.rect, point));
    if (groundSeen(world, view, front, x, y)) return n;
  }
  return null;
}
