/** The wiring under the product city: a cable between two buildings for every
 * pair of capabilities whose records depend on each other
 * (`lineage.depends_on`), laid below street level from foundation to
 * foundation. Seen from below, the street turns translucent so the cables and
 * the buildings' footprints show through it; seen from above it stays solid.
 * Pure data and math; the shader draws what these functions decide. */

import {
  PLATE,
  SURFACE,
  VIEW,
  type Building3D,
  type Camera,
  type Vec3,
  type World,
} from "./scene3d";

/** A cable under the street between two buildings: the records of one depend
 * on records of the other `links` times. Its `layer` differs from that of
 * every other cable at either of its buildings, so no two run at one depth. */
export type Cable3D = { index: number; from: number; to: number; links: number; layer: number };

/** Depth of a wired building's foundation below street level. */
export const FOUNDATION = 0.8;
const CABLE_RADIUS = 0.1;
const CABLE_STEPS = 12;

/** The cables between buildings, one per pair whatever the direction. A
 * dependency inside one building, or on a record that is not in the city,
 * lays no cable. */

// @facet: registry/coverage/product-city
// @facet-role: related
export function cablesOf(world: World): Cable3D[] {
  const at = new Map(world.floors.map((f) => [f.feature.id, f.building]));
  const pairs = new Map<string, Cable3D>();
  for (const f of world.floors) {
    for (const dep of new Set(f.feature.dependsOn ?? [])) {
      const to = at.get(dep);
      if (to === undefined || to === f.building) continue;
      const [a, b] = f.building < to ? [f.building, to] : [to, f.building];
      const key = `${a}-${b}`;
      const known = pairs.get(key);
      if (known) known.links += 1;
      else pairs.set(key, { index: pairs.size, from: a, to: b, links: 1, layer: 0 });
    }
  }
  // Each cable takes the lowest layer no cable at either of its buildings holds yet.
  const held = new Map<number, Set<number>>();
  const cables = [...pairs.values()];
  for (const c of cables) {
    const a = held.get(c.from) ?? new Set<number>();
    const b = held.get(c.to) ?? new Set<number>();
    while (a.has(c.layer) || b.has(c.layer)) c.layer += 1;
    a.add(c.layer);
    b.add(c.layer);
    held.set(c.from, a);
    held.set(c.to, b);
  }
  return cables;
}

/** The cables a building is one end of; none for no building (−1). */
export function cablesAt(cables: Cable3D[], building: number): Cable3D[] {
  return building < 0 ? [] : cables.filter((c) => c.from === building || c.to === building);
}

/** The buildings at least one cable reaches. */
export function wiredBuildings(cables: Cable3D[]): number[] {
  return [...new Set(cables.flatMap((c) => [c.from, c.to]))].sort((a, b) => a - b);
}

/** How deep a cable runs: one step deeper per layer. */
export function cableDepth(cable: Cable3D): number {
  return -(FOUNDATION + 0.6 + cable.layer * 0.5);
}

/** How far apart two cable ends under one foundation stand, at the least. */
const END_GAP = 0.9;

/** Where each cable leaves each of its foundations, keyed `<cable>:<building>`.
 * A building's cables leave from points on a circle under it, each near the
 * direction it heads off in and in the order of those directions; ends that
 * would come too close are pushed apart along the circle, never more than a
 * quarter turn from their own direction, so no cable starts on the far side
 * and runs back under its own building. Where the circle is too small for
 * them, every other end moves to an inner circle. */

export function cableEnds(world: World, cables: Cable3D[]): Map<string, [number, number]> {
  const ends = new Map<string, [number, number]>();
  const byBuilding = new Map<number, { cable: Cable3D; angle: number }[]>();
  for (const c of cables)
    for (const [here, there] of [
      [c.from, c.to],
      [c.to, c.from],
    ]) {
      const a = world.buildings[here];
      const b = world.buildings[there];
      const list = byBuilding.get(here) ?? [];
      list.push({ cable: c, angle: Math.atan2(b.cz - a.cz, b.cx - a.cx) });
      byBuilding.set(here, list);
    }
  for (const [bi, list] of byBuilding) {
    const b = world.buildings[bi];
    // As far out as the foundation (inset 0.4) leaves room for the cable.
    const r = Math.max(0.3, Math.min(b.x1 - b.x0, b.z1 - b.z0) / 2 - 0.55);
    list.sort((p, q) => p.angle - q.angle || p.cable.index - q.cable.index);
    const n = list.length;
    // Start after the widest gap between directions, so the run of directions is unbroken.
    let from = 0;
    let widest = -1;
    for (let k = 0; k < n; k += 1) {
      const next = k + 1 < n ? list[k + 1].angle : list[0].angle + Math.PI * 2;
      if (next - list[k].angle > widest) [widest, from] = [next - list[k].angle, (k + 1) % n];
    }
    const order = [...list.slice(from), ...list.slice(0, from)];
    const wanted = order.map((e, k) =>
      k && e.angle < order[0].angle ? e.angle + Math.PI * 2 : e.angle,
    );
    // The angle between neighbours: enough for END_GAP on the circle, but
    // little enough that no end strays a quarter turn from its direction.
    const reach = n > 1 ? (0.95 * Math.PI) / (n - 1) : 0;
    const want = 2 * Math.asin(Math.min(1, END_GAP / (2 * r)));
    const gap = Math.min(want, reach);
    const at = [...wanted];
    for (let k = 1; k < n; k += 1) at[k] = Math.max(at[k], at[k - 1] + gap);
    // Centred on what they wanted: none strays more than half the widest push.
    const shift = Math.max(...at.map((a, k) => a - wanted[k])) / 2;
    const crowded = gap < want;
    order.forEach(({ cable }, k) => {
      const angle = at[k] - shift;
      const radius = crowded && k % 2 ? r * 0.6 : r;
      ends.set(`${cable.index}:${bi}`, [
        b.cx + Math.cos(angle) * radius,
        b.cz + Math.sin(angle) * radius,
      ]);
    });
  }
  return ends;
}

/** The way a cable runs: down from one foundation to its own depth, sagging
 * along under the street, and up into the other foundation. Every point lies
 * below street level. */

export function cableRoute(
  world: World,
  cable: Cable3D,
  ends: Map<string, [number, number]> = cableEnds(world, [cable]),
): Vec3[] {
  const [ax, az] = ends.get(`${cable.index}:${cable.from}`)!;
  const [bx, bz] = ends.get(`${cable.index}:${cable.to}`)!;
  const depth = cableDepth(cable);
  // Each pair also bows out sideways by its own amount, so cables that share
  // a direction run apart when seen from below, not only in depth.
  const length = Math.hypot(bx - ax, bz - az) || 1;
  const [px, pz] = [-(bz - az) / length, (bx - ax) / length];
  const bow = ((cable.layer % 7) - 3) * 0.7;
  const points: Vec3[] = [[ax, -FOUNDATION, az]];
  for (let i = 0; i <= CABLE_STEPS; i += 1) {
    const t = i / CABLE_STEPS;
    const arc = Math.sin(Math.PI * t);
    points.push([
      ax + (bx - ax) * t + px * bow * arc,
      depth - arc * 0.6,
      az + (bz - az) * t + pz * bow * arc,
    ]);
  }
  points.push([bx, -FOUNDATION, bz]);
  return points;
}

const unit = (v: Vec3): Vec3 => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

/** The triangles under the street: the footprint of every building (the
 * underside of its lowest storey), a foundation under each wired building and
 * a tube along each cable's route. A cable's place carries both of its
 * buildings, so the shader lights it when either is chosen or under the
 * pointer; the footprint and the foundation carry their building. */

export function wireMeshOf(world: World, cables: Cable3D[] = cablesOf(world)): Float32Array {
  const out: number[] = [];
  const uv = [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1],
  ];
  const quad = (q: Vec3[], n: Vec3, place: number[], look: number[]) => {
    for (const i of [0, 1, 2, 0, 2, 3]) out.push(...q[i], ...n, ...uv[i], ...place, ...look);
  };
  const under = (b: Building3D, inset: number, y: number, place: number[], look: number[]) => {
    const [x0, x1, z0, z1] = [b.x0 + inset, b.x1 - inset, b.z0 + inset, b.z1 - inset];
    quad(
      [
        [x0, y, z0],
        [x1, y, z0],
        [x1, y, z1],
        [x0, y, z1],
      ],
      [0, -1, 0],
      place,
      look,
    );
  };
  for (const b of world.buildings) {
    if (!b.floors.length) continue;
    under(b, 0, PLATE, [b.index, -1, b.district, 0], [SURFACE.footprint, 0, 0, 0]);
  }
  for (const bi of wiredBuildings(cables)) {
    const b = world.buildings[bi];
    const inset = 0.4;
    const [x0, x1, z0, z1] = [b.x0 + inset, b.x1 - inset, b.z0 + inset, b.z1 - inset];
    const [y0, y1] = [-FOUNDATION, -0.03];
    const place = [bi, -1, b.district, 0];
    const look = [SURFACE.foundation, 0, 0, 0];
    const sides: [Vec3[], Vec3][] = [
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
    ];
    for (const [q, n] of sides) quad(q, n, place, look);
    under(b, inset, y0, place, look);
  }
  const ends = cableEnds(world, cables);
  for (const c of cables) {
    const route = cableRoute(world, c, ends);
    const place = [c.from, c.to, -1, 0];
    const look = [SURFACE.wire, c.links, 0, 0];
    for (let i = 0; i + 1 < route.length; i += 1) {
      const p = route[i];
      const q = route[i + 1];
      const along = unit([q[0] - p[0], q[1] - p[1], q[2] - p[2]]);
      const helper: Vec3 = Math.abs(along[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
      const u = unit(cross(along, helper));
      const v = cross(along, u);
      const off = (o: Vec3, a: number, b: number): Vec3 =>
        [0, 1, 2].map((j) => o[j] + (u[j] * a + v[j] * b) * CABLE_RADIUS) as Vec3;
      const corners: [number, number][] = [
        [1, 1],
        [-1, 1],
        [-1, -1],
        [1, -1],
      ];
      for (let k = 0; k < 4; k += 1) {
        const [a1, b1] = corners[k];
        const [a2, b2] = corners[(k + 1) % 4];
        const n = unit([0, 1, 2].map((j) => u[j] * (a1 + a2) + v[j] * (b1 + b2)) as Vec3);
        quad([off(p, a1, b1), off(p, a2, b2), off(q, a2, b2), off(q, a1, b1)], n, place, look);
      }
    }
  }
  return new Float32Array(out);
}

/** Street ----------------------------------------------------------------------------------- */

/** How much of the street is left seen from below: the ground nearly
 * vanishes, the plates stay as a light veil, so the cables and the
 * footprints read through them while the districts keep their outline. */
export const SEE_THROUGH = { ground: 0.08, kerb: 0.32, plate: 0.3 } as const;

export type StreetSurface = keyof typeof SEE_THROUGH;

/** Whether the eye looks at a face from behind it: from below for a plate's
 * top, which faces up. */
export function seenFromBehind(eye: Vec3, point: Vec3, normal: Vec3): boolean {
  return (
    normal[0] * (eye[0] - point[0]) +
      normal[1] * (eye[1] - point[1]) +
      normal[2] * (eye[2] - point[2]) <
    0
  );
}

/** How opaque a face of the street is drawn: solid seen from its front (a
 * plate from above), the see-through share seen from behind (from below).
 * The shader decides the same per pixel. */

// @facet: registry/coverage/product-city
// @facet-role: related
export function streetOpacity(
  surface: StreetSurface,
  eye: Vec3,
  point: Vec3,
  normal: Vec3,
): number {
  return seenFromBehind(eye, point, normal) ? SEE_THROUGH[surface] : 1;
}

const glFloat = (n: number) => (Number.isInteger(n) ? `${n}.0` : String(n));

/** `streetOpacity` for the fragment shader, written from the same values and
 * the same rule, so the picture and the tested helper cannot drift apart:
 * `n` is the face's normal, `point` the pixel's place in the world. */
export function streetOpacityGlsl(): string {
  return `float streetOpacity(float surface, vec3 n, vec3 eye, vec3 point) {
  if (dot(n, eye - point) >= 0.0) return 1.0;
  if (surface < ${glFloat(SURFACE.ground)} + 0.5) return ${glFloat(SEE_THROUGH.ground)};
  if (abs(surface - ${glFloat(SURFACE.kerb)}) < 0.5) return ${glFloat(SEE_THROUGH.kerb)};
  return ${glFloat(SEE_THROUGH.plate)};
}`;
}

/** The top of the street: the plates' upper face. */
const STREET_TOP = PLATE;

/** How the street is drawn over the wiring. With the eye above the street it
 * is solid and writes its depth like any surface, so a plate never paints
 * over what stands on it; with the eye below it is blended as a veil and
 * leaves the depth alone, so all its layers show through one another. */

// @facet: registry/coverage/product-city
// @facet-role: related
export function streetPass(eye: Vec3): { blend: boolean; depthWrite: boolean } {
  const above = eye[1] > STREET_TOP + 0.01;
  return { blend: !above, depthWrite: above };
}

/** Where the camera goes to show the wiring: below street level, looking up
 * at the wired buildings, close enough that a few cables fill the view and
 * always somewhat nearer than the home view. Null when there is no cable: the view then
 * stays where it is. */

export function wiringView(world: World, cables: Cable3D[], home: number): Partial<Camera> | null {
  const wired = wiredBuildings(cables).map((i) => world.buildings[i]);
  if (!wired.length) return null;
  const x0 = Math.min(...wired.map((b) => b.x0));
  const x1 = Math.max(...wired.map((b) => b.x1));
  const z0 = Math.min(...wired.map((b) => b.z0));
  const z1 = Math.max(...wired.map((b) => b.z1));
  const extent = Math.max(x1 - x0, z1 - z0);
  return {
    tx: (x0 + x1) / 2,
    // Aimed a little below the street, where the cables run.
    ty: -1,
    tz: (z0 + z1) / 2,
    pitch: VIEW.underPitch,
    dist: Math.min(home * 0.8, Math.max(VIEW.minDist * 3, extent * 1.1)),
  };
}
