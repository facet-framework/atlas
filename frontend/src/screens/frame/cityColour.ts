/** The colours of the product city, worked out in OKLCH so that lightness and chroma change without the hue drifting.
 *
 * - In the dark theme the city's good and warning colours are the theme's
 *   own (`--t-intent-ok`, `--t-intent-warn`), darker and a little less saturated, so the
 *   buildings do not glare on a dark page. The rest of Atlas keeps the theme's
 *   colours as they are.
 * - A record's storey runs from the warning colour to the
 *   good one with the share of its scenarios that have a test: all of them
 *   tested is fully green, and the more are not, the further it moves
 *   towards orange. An unbacked scenario has no test, so it counts as not
 *   tested, as in the legend "with a test".
 *
 * The legend and the tooltips read the same colours in CSS (`--atlas-city-ok`,
 * `--atlas-city-warn` in frame.css); the WebGL city needs numbers and uses the
 * functions here. Both read the same constants. */

import type { Rgb } from "./scene3d";

/** How the dark theme changes the city's good and warning colours: their
 * OKLCH lightness and chroma are multiplied by these. frame.css repeats them
 * in its `oklch(from …)` declarations. */
export const CITY_DARK = { lightness: 0.78, chroma: 0.85 } as const;

export type Oklch = [l: number, c: number, h: number];

const toLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const toGamma = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

type Matrix = readonly [Rgb, Rgb, Rgb];
const times = (m: Matrix, v: Rgb): Rgb =>
  m.map(([x, y, z]) => x * v[0] + y * v[1] + z * v[2]) as unknown as Rgb;

// The OKLab steps (Bjorn Ottosson): linear sRGB to cone responses, their cube
// roots to Lab, and both ways back. The fragment shader uses the same numbers.
const RGB_TO_LMS: Matrix = [
  [0.4122214708, 0.5363325363, 0.0514459929],
  [0.2119034982, 0.6806995451, 0.1073969566],
  [0.0883024619, 0.2817188376, 0.6299787005],
];
const LMS_TO_LAB: Matrix = [
  [0.2104542553, 0.793617785, -0.0040720468],
  [1.9779984951, -2.428592205, 0.4505937099],
  [0.0259040371, 0.7827717662, -0.808675766],
];
const LAB_TO_LMS: Matrix = [
  [1, 0.3963377774, 0.2158037573],
  [1, -0.1055613458, -0.0638541728],
  [1, -0.0894841775, -1.291485548],
];
const LMS_TO_RGB: Matrix = [
  [4.0767416621, -3.3077115913, 0.2309699292],
  [-1.2684380046, 2.6097574011, -0.3413193965],
  [-0.0041960863, -0.7034186147, 1.707614701],
];

/** An sRGB colour (0..1 channels) in OKLCH: lightness 0..1, chroma, hue in degrees. */
export function oklchOf(rgb: Rgb): Oklch {
  const lms = times(RGB_TO_LMS, rgb.map(toLinear) as unknown as Rgb).map(Math.cbrt);
  const [L, A, B] = times(LMS_TO_LAB, lms as unknown as Rgb);
  const C = Math.hypot(A, B);
  const H = C < 1e-7 ? 0 : ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360;
  return [L, C, H];
}

/** An OKLCH colour back in sRGB, each channel clipped to the screen's range
 * as the browser clips a CSS colour it cannot show. */
export function rgbOf([L, C, H]: Oklch): Rgb {
  const a = C * Math.cos((H * Math.PI) / 180);
  const b = C * Math.sin((H * Math.PI) / 180);
  const lms = times(LAB_TO_LMS, [L, a, b]).map((v) => v ** 3);
  return times(LMS_TO_RGB, lms as unknown as Rgb).map((v) =>
    clamp01(toGamma(clamp01(v))),
  ) as unknown as Rgb;
}

/** How much lighter a window whose scenario carries media is: its OKLCH
 * lightness is multiplied by this, its hue stays. */
export const MEDIA_LIGHTER = 1.3;
/** Halvings of the chroma search that keeps a lightened colour on screen. */
const FIT_STEPS = 12;
/** How far past 0..1 a linear channel may sit and still count as on screen. */
const FIT_SLACK = 0.001;

const labToLinear = (lab: Rgb): Rgb =>
  times(LMS_TO_RGB, times(LAB_TO_LMS, lab).map((v) => v ** 3) as unknown as Rgb);
const onScreen = (lin: Rgb) => lin.every((v) => v >= -FIT_SLACK && v <= 1 + FIT_SLACK);

// @facet: registry/coverage/product-city
// @facet-role: related
/** A window's colour when its scenario carries media: `MEDIA_LIGHTER` times
 * as light in OKLCH, at most white, in the same hue. A colour that light would
 * leave the screen's range at its chroma, so its chroma is lowered just enough
 * to stay on it, as CSS maps a colour into the screen's gamut; the lightness
 * is what the reader is meant to see. */
export function mediaLight(rgb: Rgb): Rgb {
  const lms = times(RGB_TO_LMS, rgb.map(toLinear) as unknown as Rgb).map(Math.cbrt);
  const [l, a, b] = times(LMS_TO_LAB, lms as unknown as Rgb);
  const L = Math.min(1, l * MEDIA_LIGHTER);
  const at = (k: number) => labToLinear([L, a * k, b * k]);
  let k = 1;
  if (!onScreen(at(1))) {
    let [lo, hi] = [0, 1];
    for (let i = 0; i < FIT_STEPS; i++) {
      const mid = (lo + hi) / 2;
      if (onScreen(at(mid))) lo = mid;
      else hi = mid;
    }
    k = lo;
  }
  return at(k).map((v) => clamp01(toGamma(clamp01(v)))) as unknown as Rgb;
}

const glsl = (n: number) => (Number.isInteger(n) ? `${n}.0` : String(n));
// GLSL fills a mat3 column by column: given a matrix's rows, `v * m` is the
// row-major product the TypeScript above computes.
const glslRows = (m: Matrix) => `mat3(${m.flat().map(glsl).join(", ")})`;

/** `mediaLight` for the fragment shader, written from the same matrices,
 * factor and search. */
export function mediaLightGlsl(): string {
  return `vec3 labToLinear(vec3 lab) {
  vec3 lms = lab * ${glslRows(LAB_TO_LMS)};
  return (lms * lms * lms) * ${glslRows(LMS_TO_RGB)};
}
bool onScreen(vec3 lin) {
  return all(greaterThanEqual(lin, vec3(-${glsl(FIT_SLACK)}))) &&
    all(lessThanEqual(lin, vec3(${glsl(1 + FIT_SLACK)})));
}
vec3 mediaLight(vec3 c) {
  vec3 lin = mix(c / 12.92, pow((max(c, 0.0) + 0.055) / 1.055, vec3(2.4)), step(0.04045, c));
  vec3 lab = pow(max(lin * ${glslRows(RGB_TO_LMS)}, 0.0), vec3(1.0 / 3.0)) * ${glslRows(LMS_TO_LAB)};
  lab.x = min(1.0, lab.x * ${glsl(MEDIA_LIGHTER)});
  float k = 1.0;
  if (!onScreen(labToLinear(lab))) {
    float lo = 0.0;
    float hi = 1.0;
    for (int i = 0; i < ${FIT_STEPS}; i++) {
      float mid = (lo + hi) / 2.0;
      if (onScreen(labToLinear(vec3(lab.x, lab.yz * mid)))) lo = mid;
      else hi = mid;
    }
    k = lo;
  }
  lin = clamp(labToLinear(vec3(lab.x, lab.yz * k)), 0.0, 1.0);
  return mix(lin * 12.92, 1.055 * pow(lin, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, lin));
}`;
}

/** The city's version of a theme colour: the colour itself in the light
 * theme, darker and calmer in the dark one (`CITY_DARK`). */
export function cityTone(rgb: Rgb, dark: boolean): Rgb {
  if (!dark) return rgb;
  const [l, c, h] = oklchOf(rgb);
  return rgbOf([l * CITY_DARK.lightness, c * CITY_DARK.chroma, h]);
}

/** The share of a record's scenarios with a test, 0..1; null when it has none. */
export function testedShare(proven: number, scenarios: number): number | null {
  if (!scenarios) return null;
  return Math.max(0, Math.min(scenarios, proven)) / scenarios;
}

// @facet: registry/coverage/product-city
// @facet-role: related
/** The colour at `share` (0..1) between the warning colour (0) and the good
 * one (1), interpolated in OKLCH along the shorter way round the hue circle,
 * as CSS `color-mix(in oklch, …)` does. */
export function cityMix(warn: Rgb, ok: Rgb, share: number): Rgb {
  const k = clamp01(share);
  const [l0, c0, h0] = oklchOf(warn);
  const [l1, c1, h1] = oklchOf(ok);
  let dh = h1 - h0;
  if (dh > 180) dh -= 360;
  if (dh < -180) dh += 360;
  return rgbOf([l0 + (l1 - l0) * k, c0 + (c1 - c0) * k, (h0 + dh * k + 360) % 360]);
}

/** The facade of a storey nearer than "Areas": a neutral grey between the
 * page's raised surface and its faint text colour, without any hue, so only
 * the windows carry colour. Light enough in the light theme to
 * set the windows off (`FACADE_DEPTH`), dark in the dark one. */
export function cityFacade(surface: Rgb, faint: Rgb, dark: boolean): Rgb {
  const [l0] = oklchOf(surface);
  const [l1] = oklchOf(faint);
  const k = dark ? FACADE_DEPTH.dark : FACADE_DEPTH.light;
  return rgbOf([l0 + (l1 - l0) * k, 0, 0]);
}

/** How far the facade goes from the surface towards the faint text colour. */
export const FACADE_DEPTH = { light: 0.75, dark: 0.5 } as const;
