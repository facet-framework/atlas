import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  CITY_DARK,
  MEDIA_LIGHTER,
  cityMix,
  cityTone,
  mediaLight,
  mediaLightGlsl,
  oklchOf,
  rgbOf,
  testedShare,
} from "./cityColour";
import type { Rgb } from "./scene3d";

const hex = (h: string): Rgb =>
  [0, 2, 4].map((i) => parseInt(h.slice(1 + i, 3 + i), 16) / 255) as Rgb;
/** The theme's good and warning colours, light and dark (facet theme). */
const OK = { light: hex("#1f8a5b"), dark: hex("#5fcf9a") };
const WARN = { light: hex("#c4501c"), dark: hex("#f0915f") };
/** The largest difference between two colours' channels. */
const gap = (a: number[], e: number[]) => Math.max(...a.map((v, i) => Math.abs(v - e[i])));
const near = (a: number[], e: number[], digits = 3) =>
  expect(gap(a, e)).toBeLessThan(10 ** -digits / 2);

describe("the city's colours in OKLCH", () => {
  it("converts to OKLCH and back without changing a colour", () => {
    for (const c of [OK.light, OK.dark, WARN.light, WARN.dark, [1, 1, 1] as Rgb])
      expect(gap(rgbOf(oklchOf(c)), c)).toBeLessThan(5e-5);
    // White is lightness 1 without chroma.
    expect(gap(oklchOf([1, 1, 1]).slice(0, 2), [1, 0])).toBeLessThan(5e-4);
  });

  it("runs from orange with no scenario tested to green with all of them", () => {
    near(cityMix(WARN.light, OK.light, 0), WARN.light);
    near(cityMix(WARN.light, OK.light, 1), OK.light);
    // Out of range is held at the ends.
    near(cityMix(WARN.light, OK.light, -1), WARN.light);
    near(cityMix(WARN.light, OK.light, 2), OK.light);
    // Every step towards all tested moves the hue the same way, from orange
    // towards green, and never back.
    let hue = oklchOf(WARN.light)[2];
    for (let k = 0.1; k <= 1.0001; k += 0.1) {
      const h = oklchOf(cityMix(WARN.light, OK.light, k))[2];
      expect(h).toBeGreaterThan(hue - 1e-6);
      hue = h;
    }
    // Only a scenario with a test counts; none is no colour at all.
    expect(testedShare(3, 4)).toBe(0.75);
    expect(testedShare(9, 4)).toBe(1);
    expect(testedShare(0, 0)).toBeNull();
  });

  it("makes the good and warning colours darker and calmer in the dark theme only", () => {
    near(cityTone(OK.light, false), OK.light, 6);
    for (const c of [OK.dark, WARN.dark]) {
      const [l, ch, h] = oklchOf(c);
      const [dl, dc, dh] = oklchOf(cityTone(c, true));
      expect(dl).toBeCloseTo(l * CITY_DARK.lightness, 2);
      expect(dc).toBeCloseTo(ch * CITY_DARK.chroma, 2);
      expect(dh).toBeCloseTo(h, 0);
      expect(dl).toBeLessThan(l);
    }
  });

  it("gives the legend's CSS colours the same constants for the dark theme", () => {
    const css = readFileSync(resolve(__dirname, "../styles/frame.css"), "utf8");
    for (const name of ["ok", "warn"])
      expect(css).toContain(
        `--atlas-city-${name}: oklch(from var(--t-intent-${name}) calc(l * ${CITY_DARK.lightness}) calc(c * ${CITY_DARK.chroma}) h);`,
      );
    expect(css).toMatch(
      /:root,\s*\[data-t-mode="light"\] \{\s*--atlas-city-ok: var\(--t-intent-ok\);\s*--atlas-city-warn: var\(--t-intent-warn\);/,
    );
  });

  it("lightens a window with media by 30 % in OKLCH and writes the same steps for the shader", () => {
    const colours: Rgb[] = [
      [0.13, 0.55, 0.3],
      [0.85, 0.45, 0.1],
      [0.45, 0.47, 0.5],
      [0.2, 0.3, 0.8],
    ];
    for (const c of colours) {
      const [l, ch, h] = oklchOf(c);
      const [ml, mc, mh] = oklchOf(mediaLight(c));
      expect(MEDIA_LIGHTER).toBe(1.3);
      // The lightness is the point: 30 % up, in the same hue.
      expect(ml).toBeCloseTo(l * 1.3, 2);
      expect(mh).toBeCloseTo(h, 0);
      // Chroma only falls, and only as far as the screen needs.
      expect(mc).toBeLessThanOrEqual(ch + 1e-6);
    }
    // A quiet grey fits at its chroma and keeps it.
    expect(oklchOf(mediaLight([0.45, 0.47, 0.5]))[1]).toBeCloseTo(oklchOf([0.45, 0.47, 0.5])[1], 4);
    // At most white: a light colour cannot pass it.
    for (const v of mediaLight([0.95, 0.95, 0.95])) expect(v).toBeCloseTo(1, 5);

    // The shader's steps, read from its source and run as GLSL runs them:
    // a mat3 is filled column by column, and `v * m` takes v with each column.
    const source = mediaLightGlsl();
    const matrices = [...source.matchAll(/mat3\(([^)]*)\)/g)].map((m) =>
      m[1].split(",").map(Number),
    );
    expect(matrices).toHaveLength(4);
    // In source order: Lab to cone responses and on to linear sRGB (labToLinear),
    // then linear sRGB to cone responses and on to Lab (mediaLight).
    const [labToLms, lmsToRgb, rgbToLms, lmsToLab] = matrices;
    const times = (v: number[], m: number[]) =>
      [0, 1, 2].map((col) => v[0] * m[3 * col] + v[1] * m[3 * col + 1] + v[2] * m[3 * col + 2]);
    const factor = Number(/lab\.x \* ([\d.]+)/.exec(source)?.[1]);
    const steps = Number(/i < (\d+);/.exec(source)?.[1]);
    const slack = Number(/vec3\(-([\d.]+)\)/.exec(source)?.[1]);
    expect([factor, steps > 0, slack > 0]).toEqual([1.3, true, true]);
    const toLinear = (lab: number[]) =>
      times(
        times(lab, labToLms).map((v) => v * v * v),
        lmsToRgb,
      );
    const fits = (lin: number[]) => lin.every((v) => v >= -slack && v <= 1 + slack);
    const shader = (c: Rgb) => {
      const lin = c.map((v) => (v < 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
      const lab = times(
        times(lin, rgbToLms).map((v) => Math.max(v, 0) ** (1 / 3)),
        lmsToLab,
      );
      lab[0] = Math.min(1, lab[0] * factor);
      const at = (k: number) => toLinear([lab[0], lab[1] * k, lab[2] * k]);
      let k = 1;
      if (!fits(at(1))) {
        let [lo, hi] = [0, 1];
        for (let i = 0; i < steps; i++) {
          const mid = (lo + hi) / 2;
          if (fits(at(mid))) lo = mid;
          else hi = mid;
        }
        k = lo;
      }
      return at(k)
        .map((v) => Math.min(1, Math.max(0, v)))
        .map((v) => (v < 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055));
    };
    for (const c of colours) {
      const want = mediaLight(c);
      shader(c).forEach((v, i) => expect(v).toBeCloseTo(want[i], 4));
    }
  });
});
