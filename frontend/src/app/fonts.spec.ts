/**
 * The design system's typefaces ship with the reader: every face is a local
 * woff2 file from an installed package, its family is the one the tokens name
 * first, and the build inlines it, so no font is ever asked of the network.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(__dirname, "../..");
const fonts = readFileSync(join(__dirname, "fonts.css"), "utf8");
const tokens = readFileSync(join(root, "node_modules/@facet-tools/ui/dist/tokens.css"), "utf8");
const faces = [...fonts.matchAll(/@font-face \{([^}]*)\}/g)].map((m) => ({
  family: /font-family: "([^"]+)"/.exec(m[1])?.[1],
  weight: Number(/font-weight: (\d+)/.exec(m[1])?.[1]),
  src: /src: url\("([^"]+)"\)/.exec(m[1])?.[1] ?? "",
}));

function firstFamily(token: string): string | undefined {
  return new RegExp(`${token}: "([^"]+)"`).exec(tokens)?.[1];
}

describe("the bundled fonts", () => {
  it("gives the sans family the weights the tokens use and the mono family its regular", () => {
    expect(
      faces.filter((f) => f.family === firstFamily("--t-font-sans")).map((f) => f.weight),
    ).toEqual([300, 400, 500, 600]);
    expect(
      faces.filter((f) => f.family === firstFamily("--t-font-mono")).map((f) => f.weight),
    ).toEqual([400]);
  });

  it("names only woff2 files of installed packages, never an address", () => {
    expect(faces).toHaveLength(5);
    for (const face of faces) {
      expect(face.src).toMatch(/^@fontsource\/ibm-plex-(sans|mono)\/files\/.+\.woff2$/);
      expect(existsSync(join(root, "node_modules", face.src))).toBe(true);
    }
  });

  it("is inlined by the build and loaded before the stylesheets that use it", () => {
    expect(readFileSync(join(root, "tsup.standalone.config.ts"), "utf8")).toMatch(
      /loader: \{ "\.woff2": "dataurl" \}/,
    );
    const main = readFileSync(join(__dirname, "../standalone/main.tsx"), "utf8");
    expect(main.indexOf('"@/app/fonts.css"')).toBeGreaterThan(-1);
    expect(main.indexOf('"@/app/fonts.css"')).toBeLessThan(main.indexOf('"@/app/globals.css"'));
  });
});
