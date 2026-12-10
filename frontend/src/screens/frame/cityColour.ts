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

/** An sRGB colour (0..1 channels) in OKLCH: lightness 0..1, chroma, hue in degrees. */
export function oklchOf(rgb: Rgb): Oklch {
  const [r, g, b] = rgb.map(toLinear);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const C = Math.hypot(A, B);
  const H = C < 1e-7 ? 0 : ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360;
  return [L, C, H];
}

/** An OKLCH colour back in sRGB, each channel clipped to the screen's range
 * as the browser clips a CSS colour it cannot show. */
export function rgbOf([L, C, H]: Oklch): Rgb {
  const a = C * Math.cos((H * Math.PI) / 180);
  const b = C * Math.sin((H * Math.PI) / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const r = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  const g = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  const bl = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;
  return [r, g, bl].map((v) => clamp01(toGamma(clamp01(v)))) as Rgb;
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
