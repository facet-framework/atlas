// The extension's settings page, bundled the way the extension ships it and
// run in a DOM with the background worker stood in. Bundling renames a local
// that shadows an import (`label` becomes `label2`), so a shadowed label
// helper shows up here as it does in the browser.
// @facet: workspace/hosting/browser-extension
// @facet-role: verifies
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { build } from "esbuild";
import { JSDOM } from "jsdom";

const bundle = (
  await build({
    entryPoints: [new URL("../extension/account.mjs", import.meta.url).pathname],
    bundle: true,
    write: false,
    format: "iife",
    platform: "browser",
    logLevel: "silent",
  })
).outputFiles[0].text;
const markup = await readFile(new URL("../extension/account.html", import.meta.url), "utf8");

const windows = [];
after(() => windows.forEach((w) => w.close()));

const settle = async (w, check) => {
  for (let i = 0; i < 200; i++) {
    if (check()) return;
    await new Promise((resolve) => w.setTimeout(resolve, 5));
  }
  assert.fail("the settings page did not settle");
};

function page({ stored = { maxFiles: 5000, maxDownloadMiB: 64, retentionMinutes: 480 }, save } = {}) {
  const dom = new JSDOM(markup, {
    url: "chrome-extension://ext/account.html",
    runScripts: "outside-only",
    pretendToBeVisual: true,
  });
  const w = dom.window;
  const sent = [];
  const answers = {
    status: () => ({ connected: true, login: "octo", approved: ["acme/app"], expiresAt: Date.now() + 3600000 }),
    repositories: () => ({ repositories: ["acme/app", "acme/tools"] }),
    settings: () => stored,
    "save-settings": (message) => (save ? save(message.settings) : message.settings),
    "cache-status": () => ({ entries: 0, bytes: 0, maxBytes: 96 * 1024 * 1024, privateEntries: 0 }),
    "gitlab-list": () => ({
      instances: [
        {
          origin: "https://gitlab.example.com",
          connected: true,
          login: "octo",
          expiresAt: Date.now() + 3600000,
          approved: ["group/app"],
        },
      ],
    }),
    "gitlab-repositories": () => ({ repositories: ["group/app", "group/lib"] }),
  };
  w.chrome = {
    runtime: {
      getManifest: () => ({ version: "0" }),
      sendMessage: async (message) => {
        sent.push(JSON.parse(JSON.stringify(message)));
        const answer = answers[message.action];
        if (!answer) return { error: `unexpected ${message.action}` };
        try {
          return answer(message);
        } catch (error) {
          return { error: error.message };
        }
      },
    },
    tabs: { getCurrent: async () => ({ id: 1 }) },
    identity: { getRedirectURL: () => "https://ext.chromiumapp.org/" },
    permissions: { request: async () => true },
  };
  w.eval(bundle);
  windows.push(w);
  return { w, $: (id) => w.document.getElementById(id), sent };
}

test("The settings page lists the granted repositories and loads the settings without an error", async () => {
  const { w, $ } = page();
  await settle(
    w,
    () => !$("error").hidden || ($("max-files").value !== "" && $("repositories").children.length > 0),
  );
  assert.equal($("error").hidden, true, `no error is shown: ${$("error").textContent}`);
  const rows = [...$("repositories").children].map((row) => row.textContent);
  assert.deepEqual(rows, ["acme/appRevoke", "acme/toolsGrant"]);
  assert.equal($("max-files").value, "5000");
  assert.equal($("max-download").value, "64");
  assert.equal($("retention").value, "480");
});

test("The GitLab section lists its projects with grant buttons", async () => {
  const { w } = page();
  const rows = () => [...w.document.querySelectorAll("#gitlab-controls .atlas-projects li")];
  await settle(w, () => rows().length > 0 || !w.document.getElementById("error").hidden);
  assert.deepEqual(
    rows().map((row) => row.textContent),
    ["group/appRevoke", "group/libGrant"],
  );
  assert.equal(w.document.getElementById("error").hidden, true);
});

test("Saving sends the file and download limits and the sign-in duration", async () => {
  const { w, $, sent } = page();
  await settle(w, () => $("max-download").value !== "");
  $("max-files").value = "20000";
  $("max-download").value = "256";
  $("settings-form").dispatchEvent(new w.Event("submit", { cancelable: true }));
  await settle(w, () => $("settings-status").textContent !== "");
  assert.deepEqual(sent.find((m) => m.action === "save-settings").settings, {
    maxFiles: 20000,
    maxDownloadMiB: 256,
    retentionMinutes: 480,
  });
  assert.equal($("error").hidden, true);
});

test("The download limit field offers the range the settings accept", async () => {
  const { w, $ } = page();
  await settle(w, () => $("max-download").value !== "" && $("cache-status").textContent.includes("0 files"));
  assert.equal($("max-download").min, "16");
  assert.equal($("max-download").max, "256");
});
