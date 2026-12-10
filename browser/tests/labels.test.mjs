import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { label, labelLanguage } from "../extension/labels.mjs";
import { manifestFor, manifestMessages } from "../extension/manifest.mjs";

const browserRoot = fileURLToPath(new URL("../", import.meta.url));
const catalogue = (language) =>
  JSON.parse(
    readFileSync(
      join(browserRoot, `../frontend/src/i18n/locales/${language}.json`),
      "utf8",
    ),
  );

test("Extension labels follow the saved reader language, then browser preferences", () => {
  assert.equal(labelLanguage("de", ["en-US"]), "de");
  assert.equal(labelLanguage(null, ["fr-FR", "de-AT", "en"]), "de");
  assert.equal(labelLanguage("xx", ["fr"]), "en");
  assert.equal(labelLanguage(null, []), "en");
});

test("Labels fill placeholders, choose plural forms and fall back visibly", () => {
  const key = "ui.browser-extension.account-connected-login-until-until";
  assert.equal(
    label(key, { login: "octocat", until: "10:00" }, "en"),
    "Connected as octocat · until 10:00",
  );
  const german = label(key, { login: "octocat", until: "10:00" }, "de");
  assert.match(german, /octocat/);
  assert.notEqual(german, label(key, { login: "octocat", until: "10:00" }, "en"));
  const count = "ui.browser-extension.account-count-repositories-granted-granted";
  assert.equal(
    label(count, { count: 1, granted: 0 }, "en"),
    "1 repository · 0 granted",
  );
  assert.equal(
    label(count, { count: 3, granted: 2 }, "en"),
    "3 repositories · 2 granted",
  );
  // An unknown language reads English; an unknown key stays visible as the key.
  assert.equal(label(key, { login: "a", until: "b" }, "fr"), "Connected as a · until b");
  assert.equal(label("ui.browser-extension.missing"), "ui.browser-extension.missing");
});

test("Every label key in extension code resolves in English and German", () => {
  const sources = [];
  const walk = (folder) => {
    for (const name of readdirSync(folder)) {
      const path = join(folder, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.(mjs|jsx)$/.test(name)) sources.push(path);
    }
  };
  for (const folder of ["extension", "overlay", "repository", "runtime"])
    walk(join(browserRoot, folder));
  const keys = new Map();
  for (const file of sources)
    for (const [key] of readFileSync(file, "utf8").matchAll(
      /ui\.browser-[a-z0-9-]+\.[a-z0-9-]+/g,
    ))
      keys.set(key, relative(browserRoot, file));
  assert.ok(keys.size > 100, `only ${keys.size} label keys found`);
  const resolves = (tree, key) => {
    const [, area, leaf] = key.split(".");
    const labels = tree.ui[area] ?? {};
    return (
      typeof labels[leaf] === "string" ||
      (typeof labels[`${leaf}-one`] === "string" &&
        typeof labels[`${leaf}-other`] === "string")
    );
  };
  for (const language of ["en", "de"]) {
    const tree = catalogue(language);
    const missing = [...keys].filter(([key]) => !resolves(tree, key));
    assert.deepEqual(missing, [], `${language}: unresolved label keys`);
  }
});

test("The manifest names the product and localizes its description and action", () => {
  const manifest = manifestFor("chromium");
  assert.equal(manifest.name, "FACET Atlas");
  assert.equal(manifest.default_locale, "en");
  assert.equal(manifest.description, "__MSG_extensionDescription__");
  assert.equal(manifest.action.default_title, "__MSG_actionTitle__");
  for (const language of ["en", "de"]) {
    const messages = manifestMessages(language);
    for (const name of ["extensionDescription", "actionTitle"])
      assert.ok(messages[name].message.length > 0, `${language}: ${name}`);
  }
});
