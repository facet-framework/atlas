/** The WebGL side of the 3D product city: one program, the city's buffer and
 * one for the wiring under the street. One draw call per frame, or three with
 * the wiring: the solid city, the cables, then the street over them. It draws
 * only when asked to; the component decides when a frame is due.
 *
 * Every building stands as it is at every zoom. `uFlat` only blends its look:
 * the plan's flat colours and thin lines, or the city's light, the seams
 * between its storeys and their windows, so nothing is swapped or moved.
 * `uDetail` blends each building between its storeys, grey with seams and
 * windows that carry their colours, and one colour for the whole building,
 * the median of its storeys, as "Areas" shows it (`detailOf`, `medianTint`). */

import {
  WINDOW,
  windowRowGlsl,
  STRIDE,
  SURFACE,
  CITY_STRIDE,
  PLAN_FLOOR,
  TOWER_STOREY,
  type Palette,
  type Rgb,
  type Vec3,
} from "./scene3d";
import { mediaLightGlsl } from "./cityColour";
import { streetOpacityGlsl, streetPass } from "./wiring3d";

const glFloat = (n: number) => (Number.isInteger(n) ? `${n}.0` : String(n));

const VERTEX = `
attribute vec3 aPos;
attribute vec3 aNormal;
attribute vec2 aUv;
attribute vec4 aPlace;
attribute vec4 aLook;
attribute vec3 aTint;
// The face's size in world units, and in z its record's drift and media
// (\`driftAndMedia\`): one attribute, so the city stays within the eight that
// WebGL 1 promises.
attribute vec3 aSize;
attribute vec3 aWhole;
uniform mat4 uMatrix;
// How much of the plan the view is.
uniform float uFlat;
varying vec3 vPos;
varying vec3 vNormal;
varying vec2 vUv;
varying vec4 vPlace;
varying vec4 vLook;
varying vec3 vTint;
varying float vFlat;
varying vec2 vSize;
varying float vDrift;
// How many windows of each state carry media, drawn first in their group;
// three floats, so they pack beside the vec3 varyings.
varying float vMediaProven;
varying float vMediaUnbacked;
varying float vMediaOpen;
varying vec3 vWhole;
void main() {
  vFlat = uFlat;
  vWhole = aWhole;
  vSize = aSize.xy;
  float media = floor(aSize.z / 2.0 + 0.25);
  vDrift = aSize.z - 2.0 * media;
  vMediaProven = mod(media, 64.0);
  vMediaUnbacked = mod(floor(media / 64.0 + 0.001), 64.0);
  vMediaOpen = floor(media / 4096.0 + 0.0001);
  vPos = aPos;
  vTint = aTint;
  vNormal = aNormal;
  vUv = aUv;
  vPlace = aPlace;
  vLook = aLook;
  gl_Position = uMatrix * vec4(aPos, 1.0);
}
`;

const fragment = (
  edges: boolean,
) => `${edges ? "#extension GL_OES_standard_derivatives : enable\n#define EDGES 1" : ""}
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec3 vPos;
varying vec3 vNormal;
varying vec2 vUv;
varying vec4 vPlace;
varying vec4 vLook;
varying vec3 vTint;
varying float vFlat;
// The face's size in world units, and whether its record has drift.
varying vec2 vSize;
varying float vDrift;
varying float vMediaProven;
varying float vMediaUnbacked;
varying float vMediaOpen;
// Whether windows whose scenario carries media are lighter (\`mediaLight\`).
uniform float uMedia;
// The one colour of the building as a whole.
varying vec3 vWhole;
// How much of the storeys' detail shows: 1 each storey grey, with seams,
// windows and its marks; 0 the building in one colour.
uniform float uDetail;
// The plan's colours, and the camera's right, which tells a building's left
// side from its right.
uniform vec3 uSurface, uRaised, uLine, uLineStrong, uPaper, uInk, uPlanLine, uRight;
// Device pixels per CSS pixel: the plan's lines are as thin as its own.
uniform float uPx;
uniform vec3 uBg, uGround, uDot, uPlate, uKerb, uBody, uOk, uPlan, uWarn, uSignal, uRest;
uniform vec3 uFocus;
// The neutral facade of a storey: its windows carry the colours.
uniform vec3 uFacade;
uniform float uFog;
uniform float uBuilding, uFloor, uDistrict, uHover;
// Towers mode: a record stands alone, so only its own tower lights under the
// pointer (uHoverFloor) and a chosen record does not wash its capability.
uniform float uTowers, uHoverFloor;
// Towers mode at "Records": a storey is a scenario. The chosen record's chosen
// storey and the storey under the pointer, counted from the ground; -1 for
// the whole tower.
uniform float uStorey, uHoverStorey;
// A count lens is on: a chosen area's storeys take a faint wash of the signal,
// and the storeys carry no lifecycle marks.
uniform float uCountLens;
uniform vec3 uEye;
// uPass: 0 draws everything solid; with the wiring, 1 all but the street and
// 2 only the street, see-through where the eye looks at it from behind.
uniform float uPass;

bool same(float a, float b) { return b > -0.5 && abs(a - b) < 0.5; }
${streetOpacityGlsl()}
${windowRowGlsl()}
bool is(float surface, float s) { return abs(surface - s) < 0.5; }
// Whether this storey lights as the one under the pointer, or as part of the
// chosen building.
// The storey of a tower this point belongs to; a storey's top belongs to it.
float storeyHere() {
  return floor((vPos.y - ${glFloat(PLAN_FLOOR)}) / ${glFloat(TOWER_STOREY)} - 0.001);
}
bool ofStorey(float storey) { return storey < -0.5 || abs(storeyHere() - storey) < 0.5; }
bool hovered() {
  return uTowers > 0.5
    ? same(vPlace.y, uHoverFloor) && ofStorey(uHoverStorey)
    : same(vPlace.x, uHover);
}
bool chosenStorey() {
  return same(vPlace.y, uFloor) && (uTowers < 0.5 || ofStorey(uStorey));
}
// The planned and the retired hatching and the planned dashes: with test
// coverage only; in a count lens the count colour takes their place.
bool lifecycleMarks() { return uCountLens < 0.5; }
bool inChosenBuilding() { return uTowers < 0.5 && same(vPlace.x, uBuilding); }

${mediaLightGlsl()}

// A storey's windows on one of its sides, one per scenario, sharing the side
// from margin to margin (see WINDOW and windowRow). In test coverage they are
// coloured by their states: proven, unbacked, then open; in a count lens
// (proven < 0) every window wears the record's lens colour. They belong to
// the storeys' detail and fade with it.
vec3 storeyWindows(vec3 colour) {
  float count = vLook.y;
  if (count < 0.5 || uDetail <= 0.0) return colour;
  vec3 row = windowRow(count, vSize.x);
  float along = vUv.x * vSize.x - row.x;
  float index = floor(along / row.z);
  float within = along - index * row.z;
  float inside = step(0.0, along) * step(index, count - 0.5) * step(within, row.y) *
    step(${glFloat(WINDOW.bottom)}, vUv.y) * step(vUv.y, ${glFloat(WINDOW.top)});
  bool lens = vLook.z < -0.5;
  bool proven = index < vLook.z - 0.5;
  bool unbacked = !proven && index < vLook.z + vLook.w - 0.5;
  vec3 glass = lens ? vTint : (proven ? uOk : (unbacked ? uRest : uWarn));
  // A scenario with media: its window lighter in the same colour.
  // Within each state the windows with media come first.
  bool media = lens
    ? index < vMediaProven - 0.5
    : proven
      ? index < vMediaProven - 0.5
      : unbacked
        ? index - vLook.z < vMediaUnbacked - 0.5
        : index - vLook.z - vLook.w < vMediaOpen - 0.5;
  if (media && uMedia > 0.5) glass = mediaLight(glass);
  return mix(colour, glass, inside * uDetail);
}
// A storey's own facade under the detail: grey, its windows carrying the
// colours. In a count lens a storey without scenarios has no window to wear
// the record's lens colour, so its facade wears it instead; otherwise the
// lens would not show at that storey at all.
vec3 storeyFacade() {
  bool bare = vLook.z < -0.5 && vLook.y < 0.5;
  return mix(vWhole, bare ? vTint : uFacade, uDetail);
}
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

// How much of a line of \`width\` CSS pixels along the edge of this face covers
// the pixel, smoothed over one device pixel. Without derivatives, none.
float edge(float width) {
#ifdef EDGES
  vec2 d = min(vUv, 1.0 - vUv) / max(fwidth(vUv), vec2(1e-6));
  float near = min(d.x, d.y);
  return 1.0 - smoothstep(width * uPx - 0.5, width * uPx + 0.5, near);
#else
  return 0.0;
#endif
}

// A dashed line along the edge of this face, as the plan outlines a planned
// record: dashes of two CSS pixels with gaps as long.
float dashedEdge(float width) {
#ifdef EDGES
  vec2 w = max(fwidth(vUv), vec2(1e-6));
  vec2 d = min(vUv, 1.0 - vUv) / w;
  float along = d.y < d.x ? vUv.x / w.x : vUv.y / w.y;
  return edge(width) * step(0.5, fract(along / (4.0 * uPx)));
#else
  return edge(width);
#endif
}

// The plan's drift dot: in the middle of a record's roof, the warning colour
// in a ring of the page's colour; on a storey's side, low at its left end.
vec3 driftDot(vec3 colour, vec3 n) {
  if (vDrift < 0.5) return colour;
  // The plan's dot: three drawing units of sixteen to a unit, its ring 1.2.
  float r = ${glFloat((3 / 16) * 1.6)};
  float ring = ${glFloat((1.2 / 16) * 1.6)};
  vec2 at = n.y > 0.5
    ? (vUv - 0.5) * vSize
    : vec2(vUv.x * vSize.x - 0.2, vUv.y * vSize.y - 0.25);
  float d = length(at);
  float aa = 0.02;
  vec3 ringed = mix(colour, uPaper, 1.0 - smoothstep(r + ring - aa, r + ring + aa, d));
  return mix(ringed, uWarn, 1.0 - smoothstep(r - aa, r + aa, d));
}

// The plan's look of this surface: flat colours, its building's left side and
// right side mixed with the page, and the thin lines of its plates and roofs.
vec3 planLook(float surface, vec3 n) {
  bool roof = n.y > 0.5;
  if (is(surface, ${glFloat(SURFACE.plate)}) || is(surface, ${glFloat(SURFACE.kerb)})) {
    // A chosen area: a faint wash and a broad edge in the signal colour.
    bool chosen = same(vPlace.z, uDistrict);
    if (!roof) return chosen ? uSignal : uLineStrong;
    vec3 plate = chosen ? mix(uSurface, uSignal, 0.08) : uSurface;
    return mix(mix(plate, uLineStrong, edge(1.0)), uSignal, chosen ? edge(3.0) : 0.0);
  }
  if (is(surface, ${glFloat(SURFACE.lot)})) {
    return roof ? mix(uRaised, uLine, edge(1.0)) : uLine;
  }
  if (surface < ${glFloat(SURFACE.ground)} + 0.5) return uBg;
  vec3 fill = storeyFacade();
  float mine = same(vPlace.y, uFloor) ? 1.0 : 0.0;
  vec3 look;
  if (roof) {
    vec3 line = mix(mix(fill, uInk, 0.3), uSignal, mine);
    look = mix(fill, line, edge(mix(0.5, 1.6, mine)));
    look = mix(look, driftDot(look, n), uDetail);
  } else {
    // The side facing left of the view is the lighter one, as in the plan.
    look = dot(n, uRight) < 0.0 ? mix(uPaper, fill, 0.62) : mix(uPaper, fill, 0.4);
    // A chosen record's storey: its sides washed in the signal colour.
    look = mix(look, uSignal, 0.4 * mine);
  }
  // A planned record is drawn flat and outlined in dashes, as in the plan;
  // the building as a whole is not. In a count lens the count colour takes
  // the place of the lifecycle's marks.
  if (lifecycleMarks() && is(surface, ${glFloat(SURFACE.planned)}))
    look = mix(look, mix(look, uPlanLine, dashedEdge(0.8)), uDetail);
  return roof ? look : storeyWindows(look);
}

void main() {
  vec3 n = normalize(vNormal);
  float light = 0.64 + 0.36 * max(dot(n, normalize(vec3(0.4, 0.8, 0.45))), 0.0);
  float surface = vLook.x;
  bool street = surface < ${SURFACE.plate}.5 || is(surface, ${glFloat(SURFACE.kerb)});
  if (uPass > 0.5 && uPass < 1.5 && street) discard;
  if (uPass > 1.5 && !street) discard;
  vec3 colour;
  if (is(surface, ${glFloat(SURFACE.wire)})) {
    // A cable lights up with either of the buildings it joins.
    bool on = same(vPlace.x, uHover) || same(vPlace.y, uHover) ||
      same(vPlace.x, uBuilding) || same(vPlace.y, uBuilding);
    vec3 wire = mix(uRest, uPlan, 0.35);
    colour = on ? uSignal * (0.75 + 0.35 * light) : wire * light;
  } else if (is(surface, ${glFloat(SURFACE.foundation)})) {
    colour = uKerb * light * 0.85;
    if (same(vPlace.x, uHover) || same(vPlace.x, uBuilding)) colour = mix(colour, uSignal, 0.5);
  } else if (is(surface, ${glFloat(SURFACE.footprint)})) {
    colour = uBody * light;
    if (same(vPlace.x, uHover) || same(vPlace.x, uBuilding)) colour = mix(colour, uSignal, 0.35);
  } else if (is(surface, ${glFloat(SURFACE.kerb)})) {
    colour = (same(vPlace.z, uDistrict) ? uSignal : uKerb) * light;
  } else if (surface < ${SURFACE.ground}.5) {
    vec2 cell = fract(vPos.xz * 0.5) - 0.5;
    float spot = 1.0 - smoothstep(0.05, 0.1, length(cell));
    colour = mix(uGround, uDot, spot);
  } else if (surface < ${SURFACE.plate}.5) {
    colour = uPlate * light;
    // A chosen area: a wash, a broad edge and sides in the signal colour.
    if (same(vPlace.z, uDistrict)) {
      colour = mix(colour, uSignal, 0.14);
      colour = abs(n.y) < 0.5 ? uSignal * light : mix(colour, uSignal, edge(3.0));
    }
  } else if (is(surface, ${glFloat(SURFACE.lot)})) {
    colour = mix(uPlate, uKerb, 0.16) * light;
    if (same(vPlace.x, uBuilding)) colour = mix(colour, uSignal, 0.2);
  } else {
    bool side = abs(n.y) < 0.5;
    // A storey is grey, its left and right sides mixed with the page as the
    // plan mixes them; its windows carry the colours. Without the detail, the
    // whole building wears its one colour, and nothing of its storeys (their
    // stripes, seams, edges, windows and drift dots) is drawn.
    vec3 fill = storeyFacade();
    colour = side
      ? (dot(n, uRight) < 0.0 ? mix(uPaper, fill, 0.62) : mix(uPaper, fill, 0.4))
      : fill;
    float stripe = step(0.5, fract((vPos.x + vPos.y - vPos.z) * 1.4));
    if (!lifecycleMarks()) {
    } else if (surface > ${SURFACE.planned}.5) {
      colour = mix(colour, uWarn, (0.16 + 0.24 * stripe) * 0.55 * uDetail);
    } else if (surface > ${SURFACE.floor}.5) {
      colour = mix(colour, uRest, (0.3 + 0.35 * stripe) * 0.55 * uDetail);
    }
    if (uCountLens > 0.5 && same(vPlace.z, uDistrict)) colour = mix(colour, uSignal, 0.08);
    if (hovered()) colour = mix(colour, uSignal, 0.08);
    if (inChosenBuilding()) colour = mix(colour, uSignal, 0.12);
    if (chosenStorey()) colour = mix(colour, uSignal, 0.45);
    // A thin line along every edge keeps the storeys crisp at any size, in
    // the plan's line colour; a planned record is outlined in dashes, as in
    // the plan.
    colour = mix(colour, mix(colour, uInk, 0.3), edge(0.6) * uDetail);
    if (lifecycleMarks() && is(surface, ${glFloat(SURFACE.planned)}))
      colour = mix(colour, uPlan, dashedEdge(1.0) * uDetail);
    // The quiet seam under a storey belongs to the storeys' detail. The
    // windows are drawn after the selection tint: choosing a record never
    // hides what its windows say.
    if (side && vPlace.w > 0.5) colour *= mix(1.0, mix(0.9, 1.0, step(0.04, vUv.y)), uDetail);
    if (side) colour = storeyWindows(colour);
    // A tower's storey is a scenario: with media, the storey is lighter.
    if (side && uTowers > 0.5 && uMedia > 0.5 && vLook.y < 0.5 && vMediaProven > 0.5)
      colour = mix(colour, mediaLight(colour), uDetail);
    colour = mix(colour, driftDot(colour, n), uDetail);
  }
  // The plan has no fog and no ground: the page shows through where the
  // ground would be.
  float fog = smoothstep(uFog * 0.5, uFog * 1.9, distance(vPos, uFocus)) * 0.8 * (1.0 - vFlat);
  if (vFlat > 0.0) {
    vec3 plan = planLook(surface, n);
    if (hovered() && surface > ${glFloat(SURFACE.floor)} - 0.5 && surface < ${glFloat(SURFACE.kerb)} - 0.5)
      plan = min(plan * 1.25, vec3(1.0));
    colour = mix(colour, plan, vFlat);
  }
  // The street seen from behind (from below) is a veil over the wiring.
  float alpha = uPass > 1.5 ? streetOpacity(surface, n, uEye, vPos) : 1.0;
  colour = mix(colour, uBg, fog);
  if (surface < ${glFloat(SURFACE.ground)} + 0.5) {
    // Premultiplied: the canvas is see-through where the plan has no ground.
    float seen = alpha * (1.0 - vFlat);
    gl_FragColor = vec4(colour * seen, seen);
  } else {
    gl_FragColor = vec4(colour, alpha);
  }
}
`;

const COLOURS: [string, keyof Palette][] = [
  ["uBg", "bg"],
  ["uGround", "ground"],
  ["uDot", "dot"],
  ["uPlate", "plate"],
  ["uKerb", "kerb"],
  ["uBody", "body"],
  ["uOk", "ok"],
  ["uPlan", "plan"],
  ["uWarn", "warn"],
  ["uSignal", "signal"],
  ["uRest", "rest"],
  ["uSurface", "surface"],
  ["uRaised", "raised"],
  ["uLine", "line"],
  ["uLineStrong", "lineStrong"],
  ["uPaper", "paper"],
  ["uInk", "ink"],
  ["uPlanLine", "plan"],
  ["uFacade", "facade"],
];

const ATTRIBUTES: [string, number, number][] = [
  ["aPos", 3, 0],
  ["aNormal", 3, 3],
  ["aUv", 2, 6],
  ["aPlace", 4, 8],
  ["aLook", 4, 12],
];

/** The rest of a vertex of the city's own triangles, see `CITY_STRIDE`. */
const CITY_ATTRIBUTES: [string, number, number][] = [
  ["aTint", 3, 16],
  ["aSize", 3, 19],
  ["aWhole", 3, 22],
];

export type Frame = {
  matrix: Float32Array;
  palette: Palette;
  /** How much of the plan the view is, from 0 (the city) to 1 (the plan). */
  flat: number;
  /** How much of the storeys' detail shows, from 0 ("Areas": each building
   * in one colour) to 1 (every storey in its own, with seams and windows). */
  detail: number;
  /** The camera's right, in the world. */
  right: Vec3;
  /** Device pixels per CSS pixel. */
  px: number;
  focus: Vec3;
  fog: number;
  /** Indices of what is chosen or under the pointer; −1 for nothing. */
  building: number;
  floor: number;
  district: number;
  hover: number;
  /** Towers mode, and the record whose tower is under the pointer. */
  towers?: boolean;
  hoverFloor?: number;
  /** The chosen and the hovered storey of a tower, or -1 for all of it. */
  storey?: number;
  hoverStorey?: number;
  /** Whether a count lens colours the storeys. */
  countLens?: boolean;
  /** Windows, and towers' storeys, whose scenario carries media are lighter. */
  media?: boolean;
  /** The wiring under the street: drawn, with the street over it see-through
   * where the eye looks at it from below. */
  wiring: boolean;
  eye: Vec3;
};

export type Renderer = {
  /** Replaces the city's triangles (see `meshOf`) and the wiring under the street. */
  setMeshes(city: Float32Array, wires?: Float32Array): void;
  /** Draws one frame into a drawing buffer of `width` × `height` pixels. */
  draw(frame: Frame, width: number, height: number): void;
  /** Frees the buffers and the program, and gives the context back. */
  dispose(): void;
};

type Mesh = { buffer: WebGLBuffer | null; count: number };

/** A renderer on `canvas`, or null when the browser offers no WebGL or the
 * program does not build. Null is a state, not an error: the caller draws the
 * city another way. */

// @facet: registry/coverage/product-city
// @facet-role: related
export function createRenderer(canvas: HTMLCanvasElement): Renderer | null {
  let gl: WebGLRenderingContext | null = null;
  try {
    // The drawing buffer is kept, so a frame can be read back after it was
    // shown; it is multisampled, and see-through where the plan has no ground.
    gl = (canvas.getContext("webgl", {
      antialias: true,
      alpha: true,
      premultipliedAlpha: true,
      preserveDrawingBuffer: true,
    }) ?? canvas.getContext("experimental-webgl")) as WebGLRenderingContext | null;
  } catch {
    gl = null;
  }
  if (!gl || gl.isContextLost?.()) return null;
  const shader = (type: number, source: string) => {
    const s = gl!.createShader(type);
    if (!s) return null;
    gl!.shaderSource(s, source);
    gl!.compileShader(s);
    return s;
  };
  // The plan's thin lines need the derivatives of the face's coordinates.
  const edges = !!gl.getExtension("OES_standard_derivatives");
  const vs = shader(gl.VERTEX_SHADER, VERTEX);
  const fs = shader(gl.FRAGMENT_SHADER, fragment(edges));
  const program = gl.createProgram();
  if (!vs || !fs || !program) return null;
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    return null;
  }
  const g = gl;
  const attributes = ATTRIBUTES.map(([name, size, offset]) => ({
    at: g.getAttribLocation(program, name),
    size,
    offset,
  }));
  const cityAttributes = CITY_ATTRIBUTES.map(([name, size, offset]) => ({
    at: g.getAttribLocation(program, name),
    size,
    offset,
  }));
  const uniform = (name: string) => g.getUniformLocation(program, name);
  const colourAt = COLOURS.map(([name, key]) => ({ at: uniform(name), key }));
  const at = {
    matrix: uniform("uMatrix"),
    focus: uniform("uFocus"),
    fog: uniform("uFog"),
    building: uniform("uBuilding"),
    floor: uniform("uFloor"),
    district: uniform("uDistrict"),
    hover: uniform("uHover"),
    towers: uniform("uTowers"),
    hoverFloor: uniform("uHoverFloor"),
    storey: uniform("uStorey"),
    hoverStorey: uniform("uHoverStorey"),
    countLens: uniform("uCountLens"),
    media: uniform("uMedia"),
    eye: uniform("uEye"),
    pass: uniform("uPass"),
    flat: uniform("uFlat"),
    detail: uniform("uDetail"),
    right: uniform("uRight"),
    px: uniform("uPx"),
  };
  g.enable(g.DEPTH_TEST);
  const none = (): Mesh => ({ buffer: null, count: 0 });
  let city = none();
  let wires = none();
  const upload = (data: Float32Array, stride: number): Mesh => {
    const buffer = g.createBuffer();
    g.bindBuffer(g.ARRAY_BUFFER, buffer);
    g.bufferData(g.ARRAY_BUFFER, data, g.STATIC_DRAW);
    return { buffer, count: data.length / stride };
  };
  const release = () => {
    for (const m of [city, wires]) if (m.buffer) g.deleteBuffer(m.buffer);
    city = none();
    wires = none();
  };
  /** Draws a mesh: the city's own, with its storeys' colours and sizes and
   * the plan's look as far as `flat` asks; or the wiring, which has neither. */
  const run = (m: Mesh, pass: number, flat: number, own: boolean) => {
    if (!m.buffer || !m.count) return;
    const stride = own ? CITY_STRIDE : STRIDE;
    g.uniform1f(at.pass, pass);
    g.uniform1f(at.flat, own ? flat : 0);
    g.bindBuffer(g.ARRAY_BUFFER, m.buffer);
    for (const a of attributes) {
      if (a.at < 0) continue;
      g.enableVertexAttribArray(a.at);
      g.vertexAttribPointer(a.at, a.size, g.FLOAT, false, stride * 4, a.offset * 4);
    }
    for (const a of cityAttributes) {
      if (a.at < 0) continue;
      if (own) {
        g.enableVertexAttribArray(a.at);
        g.vertexAttribPointer(a.at, a.size, g.FLOAT, false, stride * 4, a.offset * 4);
      } else {
        g.disableVertexAttribArray(a.at);
        g.vertexAttrib3f(a.at, 0, 0, 0);
      }
    }
    g.drawArrays(g.TRIANGLES, 0, m.count);
  };
  let alive = true;
  return {
    setMeshes(c, w) {
      if (!alive) return;
      release();
      city = upload(c, CITY_STRIDE);
      if (w) wires = upload(w, STRIDE);
    },
    draw(frame, width, height) {
      if (!alive) return;
      const { palette: p } = frame;
      g.viewport(0, 0, width, height);
      // Premultiplied: the plan has no ground, and the page shows through.
      const sky = 1 - frame.flat;
      g.clearColor(p.bg[0] * sky, p.bg[1] * sky, p.bg[2] * sky, sky);
      g.clear(g.COLOR_BUFFER_BIT | g.DEPTH_BUFFER_BIT);
      const mesh = city;
      if (!mesh.buffer) return;
      g.useProgram(program);
      g.uniformMatrix4fv(at.matrix, false, frame.matrix);
      for (const c of colourAt) g.uniform3fv(c.at, p[c.key] as Rgb);
      g.uniform3fv(at.focus, frame.focus);
      g.uniform1f(at.fog, frame.fog);
      g.uniform1f(at.building, frame.building);
      g.uniform1f(at.floor, frame.floor);
      g.uniform1f(at.district, frame.district);
      g.uniform1f(at.hover, frame.hover);
      g.uniform1f(at.towers, frame.towers ? 1 : 0);
      g.uniform1f(at.hoverFloor, frame.hoverFloor ?? -1);
      g.uniform1f(at.storey, frame.storey ?? -1);
      g.uniform1f(at.hoverStorey, frame.hoverStorey ?? -1);
      g.uniform1f(at.countLens, frame.countLens ? 1 : 0);
      g.uniform1f(at.media, frame.media ? 1 : 0);
      g.uniform3fv(at.eye, frame.eye);
      g.uniform3fv(at.right, frame.right);
      g.uniform1f(at.px, frame.px);
      g.uniform1f(at.detail, frame.detail);
      if (!frame.wiring) {
        run(mesh, 0, frame.flat, true);
        return;
      }
      // The solid city and the cables first, then the street over them: from
      // above it covers them, from below it is a veil they show through.
      run(mesh, 1, frame.flat, true);
      run(wires, 0, frame.flat, false);
      const street = streetPass(frame.eye);
      if (street.blend) {
        g.enable(g.BLEND);
        // The canvas itself stays opaque: only the colour is blended, never
        // the alpha the page would show through.
        g.blendFuncSeparate(g.SRC_ALPHA, g.ONE_MINUS_SRC_ALPHA, g.ZERO, g.ONE);
      }
      g.depthMask(street.depthWrite);
      run(mesh, 2, frame.flat, true);
      g.depthMask(true);
      g.disable(g.BLEND);
    },
    dispose() {
      if (!alive) return;
      alive = false;
      if (!g.isContextLost?.()) {
        release();
        g.deleteProgram(program);
        g.deleteShader(vs);
        g.deleteShader(fs);
        g.getExtension("WEBGL_lose_context")?.loseContext();
      }
    },
  };
}
