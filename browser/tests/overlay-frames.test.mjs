// The overlay's extension frames (the pinned panel and the reader layer), their
// shortcuts and their keepalive: the bundles the extension ships, run in a DOM with the
// background port stood in. A shortcut that removes its own frame acts on the
// key's release, so the frame is still there for the keyup.
import test, { after, mock } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { JSDOM } from "jsdom";
import { keepAlive, onKeyRelease } from "../overlay/frame.mjs";

const bundleOf = async (entry) =>
  (
    await build({
      entryPoints: [new URL(entry, import.meta.url).pathname],
      bundle: true,
      write: false,
      format: "iife",
      platform: "browser",
      loader: { ".css": "text" },
      logLevel: "silent",
    })
  ).outputFiles[0].text;
const panelBundle = await bundleOf("../overlay/panel.mjs");
const layerBundle = await bundleOf("../overlay/layer.mjs");

// Closing the windows ends the frames' keepalive timers with them.
const windows = [];
after(() => windows.forEach((w) => w.close()));

function frame(bundle, markup) {
  const dom = new JSDOM(`<!doctype html><html><body>${markup}</body></html>`, {
    url: "chrome-extension://ext/frame.html#t1",
    runScripts: "outside-only",
    pretendToBeVisual: true,
  });
  const w = dom.window;
  const sent = [];
  const disconnects = [];
  w.chrome = {
    runtime: {
      connect: () => ({
        postMessage: (message) => sent.push(message),
        onMessage: { addListener() {} },
        onDisconnect: { addListener: (fn) => disconnects.push(fn) },
      }),
      getURL: (path) => "chrome-extension://ext/" + path,
      getManifest: () => ({ name: "FACET Atlas", version: "0" }),
    },
    i18n: { getUILanguage: () => "en" },
  };
  w.eval(bundle);
  const press = (type, init) =>
    w.document.body.dispatchEvent(
      new w.KeyboardEvent(type, { bubbles: true, cancelable: true, ...init }),
    );
  // Messages come from the frame's realm; compare them as plain data.
  const actions = () =>
    JSON.parse(JSON.stringify(sent.filter((m) => !/-hello$/.test(m.kind))));
  windows.push(w);
  return { w, sent, press, actions, disconnects };
}

test("The pinned panel unpins on the release of Escape, not on its press", () => {
  const f = frame(panelBundle, `<div class="fx-theme"></div>`);
  const down = f.press("keydown", { key: "Escape", code: "Escape" });
  assert.equal(down, false, "the keydown's default is prevented");
  assert.deepEqual(f.actions(), [], "nothing happens while the key is down");
  f.press("keyup", { key: "Escape", code: "Escape" });
  assert.deepEqual(f.actions(), [{ kind: "panel-unpin", token: "t1" }]);
});

test("The pinned panel's Alt+Shift+F and Alt+Shift+P act on release, even with the modifiers let go first", () => {
  const f = frame(panelBundle, `<div class="fx-theme"></div>`);
  f.press("keydown", { key: "P", code: "KeyP", altKey: true, shiftKey: true });
  f.press("keyup", { key: "p", code: "KeyP" });
  f.press("keydown", { key: "F", code: "KeyF", altKey: true, shiftKey: true });
  assert.deepEqual(f.actions(), [{ kind: "panel-paint", token: "t1" }]);
  f.press("keyup", { key: "f", code: "KeyF" });
  assert.deepEqual(f.actions(), [
    { kind: "panel-paint", token: "t1" },
    { kind: "panel-unpin", token: "t1" },
  ]);
});

test("The reader layer closes on the release of Escape, and a keyup alone does nothing", () => {
  const f = frame(layerBundle, `<div class="fx-reader"></div>`);
  f.press("keyup", { key: "Escape", code: "Escape" });
  assert.deepEqual(f.actions(), [], "a keyup without its keydown in this frame");
  f.press("keydown", { key: "Escape", code: "Escape" });
  assert.deepEqual(f.actions(), []);
  f.press("keyup", { key: "Escape", code: "Escape" });
  assert.deepEqual(f.actions(), [{ kind: "layer-close", token: "t1" }]);
});

test("A key pressed before the frame lost focus does not act on its later release", () => {
  const target = new EventTarget();
  const acted = [];
  onKeyRelease(target, (e) => e.code === "Escape" && "close", (name) => acted.push(name));
  const ev = (type, code) => Object.assign(new Event(type), { code });
  target.dispatchEvent(ev("keydown", "Escape"));
  target.dispatchEvent(new Event("blur"));
  target.dispatchEvent(ev("keyup", "Escape"));
  assert.deepEqual(acted, []);
  target.dispatchEvent(ev("keydown", "KeyA"));
  target.dispatchEvent(ev("keyup", "KeyA"));
  assert.deepEqual(acted, []);
});

test("An open frame tells the background every 20 seconds that it is there, until its port closes", () => {
  mock.timers.enable({ apis: ["setInterval"] });
  try {
    const sent = [];
    const listeners = [];
    const port = { postMessage: (m) => sent.push(m), onDisconnect: { addListener: (fn) => listeners.push(fn) } };
    keepAlive(port, "t1");
    mock.timers.tick(19999);
    assert.equal(sent.length, 0);
    mock.timers.tick(1);
    mock.timers.tick(20000);
    assert.deepEqual(sent, [
      { kind: "keepalive", token: "t1" },
      { kind: "keepalive", token: "t1" },
    ]);
    listeners.forEach((fn) => fn());
    mock.timers.tick(60000);
    assert.equal(sent.length, 2, "nothing after the port closed");
  } finally {
    mock.timers.reset();
  }
});
