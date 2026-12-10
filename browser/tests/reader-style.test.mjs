import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const globals = read("../../frontend/src/app/globals.css");
const shell = read("../../frontend/src/chrome/shell.css");
const build = read("../scripts/build.mjs");
const rules = (css) =>
  [...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(
    ([, selector, body]) => ({ selector: selector.trim(), body }),
  );

test("Selection colours use theme tokens in the extension and in dark mode", () => {
  assert.match(build, /<html data-atlas-host="extension">/);
  const selection = rules(globals).filter((rule) =>
    rule.selector.includes("::selection"),
  );
  assert.ok(selection.some(({ selector, body }) =>
    selector === 'html[data-t-mode="dark"] ::selection' &&
    /color-mix\(in srgb, var\(--t-intent-signal\) \d+%, var\(--t-fg-default\)\)/.test(body)
  ));
  for (const rule of selection) {
    for (const selector of rule.selector.split(","))
      assert.match(selector.trim(), /^html\[(?:data-atlas-host="extension"|data-t-mode="dark")\] /);
    assert.doesNotMatch(rule.body, /#[0-9a-f]{3,8}\b|rgba?\(/i);
  }
});

test("The extension's cache notice uses theme tokens, not fixed colours", () => {
  const cache = rules(shell).filter((rule) =>
    rule.selector.includes("t-boot__cache"),
  );
  assert.ok(cache.length > 0);
  for (const rule of cache)
    assert.doesNotMatch(rule.body, /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
});
