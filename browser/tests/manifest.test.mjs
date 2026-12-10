import test from "node:test";
import assert from "node:assert/strict";
import { manifestFor } from "../extension/manifest.mjs";

test("Manifests need neither loopback access nor hidden tabs", () => {
  for (const browser of ["chromium", "firefox"]) {
    const manifest = manifestFor(browser);
    assert.ok(!manifest.permissions.includes("tabHide"));
    assert.ok(
      !manifest.host_permissions.some((host) => host.includes("127.0.0.1")),
    );
    for (const script of manifest.content_scripts)
      for (const pattern of script.matches)
        assert.ok(!pattern.split("/")[2].includes(":"));
    assert.match(
      manifest.content_security_policy.extension_pages,
      /wasm-unsafe-eval/,
    );
    assert.ok(
      !manifest.web_accessible_resources
        .flatMap((entry) => entry.resources)
        .includes("scanner.wasm"),
    );
  }
});

test("Background type follows the browser", () => {
  assert.deepEqual(manifestFor("firefox").background, {
    scripts: ["background.js"],
  });
  assert.deepEqual(manifestFor("chromium").background, {
    service_worker: "background.js",
  });
});

test("Chromium serves the embedded reader only under a per-session dynamic id", () => {
  for (const entry of manifestFor("chromium").web_accessible_resources)
    assert.equal(entry.use_dynamic_url, true);
  // Firefox already uses a random per-install host for extension pages.
  for (const entry of manifestFor("firefox").web_accessible_resources)
    assert.equal(entry.use_dynamic_url, undefined);
});
