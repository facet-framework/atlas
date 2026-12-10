/**
 * A colour an embed writes into SVG attributes is a design-system role. An
 * undefined custom property leaves the stroke unset, and the coverage ring then
 * drew nothing at all.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

const tokens = readFileSync(
  join(
    __dirname,
    "../../../../frontend/node_modules/@facet-tools/ui/dist/tokens.css",
  ),
  "utf8",
);
const defined = new Set(
  [...tokens.matchAll(/(--t-[a-z0-9-]+):/g)].map((m) => m[1]),
);

it("names only roles the design system defines in the embeds' SVG attributes", () => {
  const source = readFileSync(join(__dirname, "Embed.tsx"), "utf8");
  const used = [...source.matchAll(/="var\((--[a-z0-9-]+)\)"/g)].map(
    (m) => m[1],
  );
  expect(used.length).toBeGreaterThan(0);
  expect(used.filter((name) => !defined.has(name))).toEqual([]);
});
