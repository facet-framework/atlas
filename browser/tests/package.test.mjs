import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  rmSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  MANIFEST_LANGUAGES,
  manifestFor,
  manifestMessages,
} from "../extension/manifest.mjs";
test("Archives reject wrong-browser backgrounds and package deterministically", () => {
  const temp = mkdtempSync(join(tmpdir(), "facet-package-"));
  try {
    const dir = join(temp, "firefox");
    mkdirSync(dir);
    for (const name of [
      "background.js",
      "content.js",
      "reader.html",
      "reader.js",
      "reader.css",
      "account.html",
      "account.js",
      "account.css",
      "LICENSE",
      "PRIMER-LICENSE",
      "native-worker.js",
      "scanner.wasm",
      "wasm_exec.js",
      "popup.html",
      "popup.js",
      "popup.css",
      "panel.html",
      "panel.js",
      "panel.css",
      "layer.html",
      "layer.js",
      "layer.css",
      "overlay-content.js",
    ])
      writeFileSync(join(dir, name), "fixture");
    const writeMessages = (language, messages) => {
      mkdirSync(join(dir, "_locales", language), { recursive: true });
      writeFileSync(
        join(dir, "_locales", language, "messages.json"),
        JSON.stringify(messages),
      );
    };
    const script = `import runpy\nfrom pathlib import Path\nm=runpy.run_path(${JSON.stringify(resolve("scripts/package-archives.py"))})\nm['package'](Path(${JSON.stringify(temp)}), 'firefox')`;
    writeFileSync(
      join(dir, "manifest.json"),
      JSON.stringify(manifestFor("chromium")),
    );
    assert.throws(() =>
      execFileSync("python3", ["-c", script], { stdio: "pipe" }),
    );
    writeFileSync(
      join(dir, "manifest.json"),
      JSON.stringify(manifestFor("firefox")),
    );
    // Manifest text names messages; a language without them is rejected.
    assert.throws(() =>
      execFileSync("python3", ["-c", script], { stdio: "pipe" }),
    );
    const { actionTitle, ...withoutTitle } = manifestMessages("de");
    // The German catalogue carries its own manifest text; the action title is
    // the product name in every language.
    assert.equal(actionTitle.message, manifestMessages("en").actionTitle.message);
    assert.notEqual(
      manifestMessages("de").commandToggle.message,
      manifestMessages("en").commandToggle.message,
    );
    for (const language of MANIFEST_LANGUAGES)
      writeMessages(language, manifestMessages(language));
    writeMessages("de", withoutTitle);
    assert.throws(
      () => execFileSync("python3", ["-c", script], { stdio: "pipe" }),
      /de lacks actionTitle/,
    );
    writeMessages("de", manifestMessages("de"));
    execFileSync("python3", ["-c", script]);
    const zip = join(temp, `facet-atlas-firefox-${manifestFor().version}.zip`);
    const before = readFileSync(zip);
    execFileSync("python3", ["-c", script]);
    assert.deepEqual(readFileSync(zip), before);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});
