/** The owner's check must read against every ground it is drawn on: at least
 * 3:1 (WCAG non-text contrast) in each theme and mode the design system ships.
 * The colours come from the design system's tokens and the screens' own CSS,
 * resolved here the way the browser resolves them. */

import { readFileSync } from "node:fs";
import { join } from "node:path";

const read = (path: string) => readFileSync(join(__dirname, path), "utf8");
const TOKENS = outsideMedia(read("../../../node_modules/@facet-tools/ui/dist/styles.css"));
const RECORDS = read("../styles/records.css");
const FRAME = read("../styles/frame.css");
const CONTENTS = read("../styles/contents.css");

/** The stylesheet without its @media blocks: forced colours swap the palette
 * for system colours, which are not the theme being measured. */
function outsideMedia(css: string): string {
  let out = "";
  let i = 0;
  while (i < css.length) {
    const at = css.indexOf("@media", i);
    if (at < 0) return out + css.slice(i);
    out += css.slice(i, at);
    let depth = 0;
    let j = css.indexOf("{", at);
    for (; j < css.length; j++) {
      if (css[j] === "{") depth++;
      else if (css[j] === "}" && --depth === 0) break;
    }
    i = j + 1;
  }
  return out;
}

/** Each `[data-t-theme="…"][data-t-mode="…"]` block's custom properties. */
function themes(): Map<string, Map<string, string>> {
  const out = new Map<string, Map<string, string>>();
  const block = /\[data-t-theme="([^"]+)"\]\[data-t-mode="([^"]+)"\]\s*\{([^}]*)\}/g;
  for (const [, theme, mode, body] of TOKENS.matchAll(block)) {
    const vars = out.get(`${theme} ${mode}`) ?? new Map<string, string>();
    for (const [, name, value] of body.matchAll(/(--[\w-]+):\s*([^;]+);/g))
      vars.set(name, value.trim());
    out.set(`${theme} ${mode}`, vars);
  }
  return out;
}

/** The screens' coverage tokens, defined on every themed element. */
function coverageTokens(): Map<string, string> {
  const body = /:root,\s*\[data-t-mode\]\s*\{([^}]*)\}/.exec(RECORDS)?.[1] ?? "";
  return new Map([...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(([, n, v]) => [n, v.trim()]));
}

/** A declaration's value in the last rule whose selector list names this
 * selector, as the cascade would pick it among equal rules. */
function declared(css: string, selector: string, property: string): string {
  let found: string | undefined;
  const plain = css.replace(/\/\*[\s\S]*?\*\//g, "");
  for (const [, selectors, body] of plain.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!selectors.split(",").some((x) => x.trim() === selector)) continue;
    const value = new RegExp(`(?:^|;|\\s)${property}:\\s*([^;]+);`).exec(body);
    if (value) found = value[1].trim();
  }
  if (!found) throw new Error(`${selector} declares no ${property}`);
  return found;
}

function resolve(value: string, vars: Map<string, string>, depth = 0): string {
  const ref = /^var\((--[\w-]+)\)$/.exec(value);
  if (!ref) return value;
  const next = vars.get(ref[1]);
  if (!next || depth > 5) throw new Error(`${ref[1]} is not defined`);
  return resolve(next, vars, depth + 1);
}

/** A token's colour as 8-bit sRGB. The design system writes its colours in
 * oklch; the conversion is the one CSS Color 4 specifies, clipped to sRGB. */
function rgb(colour: string): [number, number, number] {
  const hex = /^#([0-9a-f]{6})$/i.exec(colour);
  if (hex) {
    const n = parseInt(hex[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  const ok = /^oklch\(\s*([\d.]+)(%?)\s+([\d.]+)\s+([\d.]+)\s*\)$/i.exec(colour);
  if (!ok) throw new Error(`not an opaque hex or oklch colour: ${colour}`);
  const l = Number(ok[1]) / (ok[2] ? 100 : 1);
  const c = Number(ok[3]);
  const h = (Number(ok[4]) * Math.PI) / 180;
  const [a, b] = [c * Math.cos(h), c * Math.sin(h)];
  const l3 = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m3 = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s3 = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const linear = [
    4.0767416621 * l3 - 3.3077115913 * m3 + 0.2309699292 * s3,
    -1.2684380046 * l3 + 2.6097574011 * m3 - 0.3413193965 * s3,
    -0.0041960863 * l3 - 0.7034186147 * m3 + 1.707614701 * s3,
  ];
  return linear.map((v) => {
    const x = Math.min(1, Math.max(0, v));
    const e = x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055;
    return Math.round(e * 255);
  }) as [number, number, number];
}

const luminance = (hex: string) => {
  const [r, g, b] = rgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** Each ground the check is drawn on, with the ink drawn on it there. */
const PLACES: { place: string; ink: string; ground: string }[] = [
  {
    place: "a lens square with a test throughout",
    ink: declared(RECORDS, ".t-b-check", "stroke"),
    ground: declared(RECORDS, ".t-b-dot--proven", "background"),
  },
  {
    place: "a lens square with scenarios still open",
    ink: declared(RECORDS, ".t-b-check", "stroke"),
    ground: declared(RECORDS, ".t-b-dot--open", "background"),
  },
  {
    place: "the record page's mosaic, a cell with a test",
    ink: declared(RECORDS, ".t-b-check", "stroke"),
    ground: declared(RECORDS, ".t-b-mosaic__on", "fill"),
  },
  {
    place: "a frame mosaic cell with a test",
    ink: declared(RECORDS, ".t-b-check", "stroke"),
    ground: declared(FRAME, ".t-a-mosaic i[data-proven]", "background"),
  },
  {
    place: "a promise cell with a test",
    ink: declared(RECORDS, ".t-b-check", "stroke"),
    ground: declared(CONTENTS, ".t-c-mosaic__cell--proven", "background"),
  },
  {
    place: "a promise cell still open",
    ink: declared(RECORDS, ".t-b-check", "stroke"),
    ground: declared(CONTENTS, ".t-c-mosaic__cell--open", "background"),
  },
  {
    place: "a lens card dot with a test",
    ink: declared(RECORDS, ".t-b-check", "stroke"),
    ground: declared(RECORDS, ".t-b-lens__mark", "background"),
  },
  {
    place: "a lens card dot still open",
    ink: declared(RECORDS, ".t-b-check", "stroke"),
    ground: declared(RECORDS, ".t-b-lens__mark--open", "background"),
  },
  {
    place: "the record's check square",
    ink: declared(RECORDS, ".t-b-check", "stroke"),
    ground: declared(RECORDS, ".t-b-proof__check", "background"),
  },
  {
    place: "the scenario's check chip",
    ink: declared(RECORDS, '.t-b-source[data-kind="confirmed"]', "--atlas-source-fg"),
    ground: declared(RECORDS, '.t-b-source[data-kind="confirmed"]', "--atlas-source-bg"),
  },
  {
    place: "the focused lens square",
    ink: declared(RECORDS, '.t-b-dot[data-state="focus"] .t-b-check', "stroke"),
    ground: declared(RECORDS, '.t-b-dot[data-state="focus"]', "background"),
  },
  {
    place: "an outlined cell, on the surface",
    ink: declared(RECORDS, ".t-b-mosaic__off + .t-b-check", "stroke"),
    ground: "var(--t-bg-surface)",
  },
];

describe("the owner's check against the ground it is drawn on", () => {
  const all = themes();
  const coverage = coverageTokens();

  it("finds every theme and mode the design system ships", () => {
    expect([...all.keys()].sort()).toEqual(["facet dark", "facet light"]);
  });

  it("reaches 3:1 on every fill the check is drawn on, in every theme and mode", () => {
    // Each failure names its place and theme, so one test covers them all.
    const below = PLACES.flatMap(({ place, ink, ground }) =>
      [...all].flatMap(([name, tokens]) => {
        const vars = new Map([...tokens, ...coverage]);
        const ratio = contrast(resolve(ink, vars), resolve(ground, vars));
        return ratio < 3 ? [`${place}, ${name}: ${ratio.toFixed(2)}:1`] : [];
      }),
    );
    expect(below).toEqual([]);
  });

  it("draws every coverage square and cell in the one shared green and orange", () => {
    const ok = [
      declared(RECORDS, ".t-b-dot--proven", "background"),
      declared(RECORDS, ".t-b-mosaic__on", "fill"),
      declared(RECORDS, ".t-b-lens__mark", "background"),
      declared(RECORDS, ".t-b-proof__check", "background"),
      declared(FRAME, ".t-a-mosaic i[data-proven]", "background"),
      declared(CONTENTS, ".t-c-mosaic__cell--proven", "background"),
    ];
    const open = [
      declared(RECORDS, ".t-b-dot--open", "background"),
      declared(RECORDS, ".t-b-lens__mark--open", "background"),
      declared(CONTENTS, ".t-c-mosaic__cell--open", "background"),
    ];
    expect(new Set(ok)).toEqual(new Set(["var(--atlas-coverage-ok)"]));
    expect(new Set(open)).toEqual(new Set(["var(--atlas-coverage-open)"]));
    // Confirmation never repaints a fill: the fill says coverage only.
    const repaint = [RECORDS, FRAME, CONTENTS].flatMap((css) =>
      [...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)]
        .filter(
          ([, sel, body]) =>
            sel.includes("[data-confirmed]") && /(^|;|\s)(background|fill):/.test(body),
        )
        .map(([, sel]) => sel.trim()),
    );
    expect(repaint).toEqual([]);
    // No cell is dimmed into a lighter green than the others.
    expect(/\.t-c-mosaic__cell--proven\s*\{[^}]*opacity/.test(CONTENTS)).toBe(false);
  });
});
