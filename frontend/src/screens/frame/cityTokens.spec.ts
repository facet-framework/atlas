/** The 3D city reads its colours from the design system's roles as the browser
 * computes them. The container has no WebGL, so this is where the colours are
 * proven: from the stylesheets Atlas ships, in both modes, every colour the
 * city draws has to come out as the role's colour and never as the grey the
 * scene falls back to when it cannot read a value. */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { oklchOf } from "./cityColour";
import { paletteOf, parseColour, type Palette, type Rgb } from "./scene3d";

const GREY: Rgb = [0.5, 0.5, 0.5];
const tokensCss = readFileSync(
  join(__dirname, "../../../node_modules/@facet-tools/ui/dist/tokens.css"),
  "utf8",
);
const frameCss = readFileSync(join(__dirname, "../styles/frame.css"), "utf8");

/** The custom properties set by the rules whose selector matches `selector`;
 * the first rule wins, so the forced-colours block further down, which lists
 * the same selectors, does not stand in for the palette. */
function declarations(css: string, selector: RegExp): Map<string, string> {
  const out = new Map<string, string>();
  const bare = css.replace(/\/\*[\s\S]*?\*\//g, "");
  for (const m of bare.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!selector.test(m[1])) continue;
    for (const d of m[2].matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g))
      if (!out.has(d[1])) out.set(d[1], d[2].trim());
  }
  return out;
}

/** What `getComputedStyle(...).getPropertyValue` gives inside a mode scope:
 * the declared text with every `var()` replaced by its own computed value. */
function computedTokens(mode: "dark" | "light"): (name: string) => string {
  const palette = declarations(
    tokensCss,
    new RegExp(`\\[data-t-theme="facet"\\]\\[data-t-mode="${mode}"\\]\\s*$`),
  );
  const atlas = new Map([
    ...declarations(frameCss, /^\s*:root,\s*\[data-t-mode\]\s*$/),
    ...declarations(
      frameCss,
      mode === "light" ? /\[data-t-mode="light"\]\s*$/ : /^\s*\[data-t-mode="dark"\]\s*$/,
    ),
  ]);
  const raw = (name: string) => atlas.get(name) ?? palette.get(name) ?? "";
  const resolve = (text: string, depth = 0): string =>
    depth > 8
      ? text
      : text.replace(/var\((--[a-z0-9-]+)\)/g, (_, name: string) => resolve(raw(name), depth + 1));
  return (name) => resolve(raw(name));
}

const chroma = (rgb: Rgb) => oklchOf(rgb)[1];
const hue = (rgb: Rgb) => oklchOf(rgb)[2];
const hueNear = (rgb: Rgb, target: number, within = 30) => {
  const d = Math.abs(((hue(rgb) - target + 540) % 360) - 180);
  return d <= within;
};

describe.each(["dark", "light"] as const)("the city's colours in the %s mode", (mode) => {
  const token = computedTokens(mode);
  const palette: Palette = paletteOf(token, mode === "dark");

  it("reads the roles as the stylesheet writes them, in OKLCH", () => {
    // The precondition: the roles really are OKLCH, so the parser is exercised on that form.
    expect(token("--t-intent-ok")).toMatch(/^oklch\(/);
    expect(parseColour(token("--t-intent-ok"))).not.toBeNull();
    expect(token("--atlas-storey-fixes-low")).toMatch(/^color-mix\(in oklab, oklch\(/);
  });

  it("draws no colour in the fallback grey", () => {
    for (const [key, value] of Object.entries(palette)) {
      const colours = (key === "storeys" ? value : [value]) as Rgb[];
      for (const c of colours) expect({ key, c }).not.toEqual({ key, c: GREY });
    }
  });

  it("keeps every role colour a colour: chroma, and the hue of its meaning", () => {
    for (const key of ["ok", "warn", "plan", "signal"] as const)
      expect(chroma(palette[key])).toBeGreaterThan(0.04);
    expect(hueNear(palette.ok, 155)).toBe(true);
    expect(hueNear(palette.warn, 50)).toBe(true);
    expect(hueNear(palette.signal, 266)).toBe(true);
    // The fixes ramp is the warning hue, rising in chroma towards its high step.
    const [zero, low, medium, high] = palette.storeys;
    expect(chroma(low)).toBeGreaterThan(chroma(zero));
    expect(chroma(medium)).toBeGreaterThan(chroma(low));
    expect(chroma(high)).toBeGreaterThan(chroma(medium));
    for (const step of [low, medium, high]) expect(hueNear(step, 50)).toBe(true);
    // A deviation is drawn in the failure colour.
    expect(hueNear(palette.storeys[6], 17)).toBe(true);
    expect(chroma(palette.storeys[6])).toBeGreaterThan(0.1);
  });

  it("would turn grey on a value it cannot read: the check above sees that", () => {
    const broken = paletteOf((name) => (name === "--t-intent-ok" ? "lab(50 40 30)" : token(name)));
    expect(broken.plan).not.toEqual(GREY);
    expect(paletteOf(() => "lab(50 40 30)").ok).toEqual(GREY);
  });
});

describe("parseColour", () => {
  it("reads an OKLCH role with alpha over the ground", () => {
    const opaque = parseColour("oklch(0.6927 0.1605 266.87)")!;
    const wash = parseColour("oklch(0.6927 0.1605 266.87 / 0.16)", [0, 0, 0])!;
    for (let i = 0; i < 3; i++) expect(wash[i]).toBeCloseTo(opaque[i] * 0.16, 5);
    expect(parseColour("oklch(1 0 266)")).toEqual([1, 1, 1].map(() => expect.closeTo(1, 3)));
  });

  it("reads color(srgb …) and both colour mixes", () => {
    expect(parseColour("color(srgb 1 0 0)")).toEqual([1, 0, 0]);
    expect(parseColour("color-mix(in srgb, #ff0000 50%, #0000ff)")).toEqual([0.5, 0, 0.5]);
    // A transparent side lends only its alpha, as in a plugin theme's wash.
    const wash = parseColour("color-mix(in srgb,#ff0000 12%,transparent)", [0, 0, 0])!;
    expect(wash.map((v) => +v.toFixed(3))).toEqual([0.12, 0, 0]);
    const mixed = parseColour("color-mix(in oklch, oklch(0.7 0.14 50) 50%, oklch(0.3 0.02 260))")!;
    expect(oklchOf(mixed)[0]).toBeCloseTo(0.5, 1);
    // In OKLab a warm colour fading into a cool grey stays warm (in OKLCH it
    // would turn magenta on the short way round to the grey's hue).
    const faded = parseColour(
      "color-mix(in oklab, oklch(0.75 0.14 52) 38%, oklch(0.21 0.017 269))",
    )!;
    expect(hueNear(faded, 52, 15)).toBe(true);
    const turned = parseColour(
      "color-mix(in oklch, oklch(0.75 0.14 52) 38%, oklch(0.21 0.017 269))",
    )!;
    expect(hueNear(turned, 52, 15)).toBe(false);
  });
});
