import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { CITY_DARK, cityMix, cityTone, oklchOf, rgbOf, testedShare } from "./cityColour";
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
});
