// The overlay's content script on a page: the bundle the extension ships,
// run in a DOM with a page that has its own listeners and markup. The test
// stands in for the browser's layout and the background port only.
import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { JSDOM } from "jsdom";
import { buildIndex } from "../overlay/index.mjs";
import { readLocalFacet, LOCAL_READ_BYTES, LOCAL_READ_MS } from "../overlay/local-read.mjs";

const bundle = (
  await build({
    entryPoints: [new URL("../overlay/content.mjs", import.meta.url).pathname],
    bundle: true,
    write: false,
    format: "iife",
    platform: "browser",
    loader: { ".css": "text" },
    logLevel: "silent",
  })
).outputFiles[0].text;

const record = `schema_version: "0.1"
id: demo/look/switch
intent:
  summary: Switch between light and dark.
contract:
  scenarios:
    - id: switch
      statement: |
        Given light mode
        When the reader presses the switch
        Then Atlas is dark
    - id: remember
      statement: |
        Given a chosen mode
        When the reader reloads
        Then the mode stays
verification:
  unit_tests:
    - id: src/switch.spec.tsx::turns dark
      proves: [switch]
`;
const index = buildIndex({ records: { "switch.yaml": record } }, { registry: "" });

// The attribute name is assembled so the record lint does not read this
// fixture page as a reference of the repository's own code.
const REF = ["data", "facet", "ref"].join("-");
const PAGE = `<!doctype html><html><head></head><body class="app">
  <header style="color: red"><button id="theme" class="app-btn" ${REF}="demo/look/switch#switch" data-rect="10,10,80,30">Theme</button>
  <button id="plain" data-rect="100,10,80,30">Plain</button>
  <button id="stray" ${REF}="demo/look/gone" data-rect="200,10,80,30">Gone</button></header>
</body></html>`;

function page(markup = PAGE) {
  const dom = new JSDOM(markup, { runScripts: "outside-only", pretendToBeVisual: true, url: "https://app.example.com/" });
  const w = dom.window;
  // Layout: elements report the box their data-rect names.
  w.HTMLElement.prototype.getBoundingClientRect = function () {
    const [x, y, width, height] = (this.dataset.rect || "0,0,0,0").split(",").map(Number);
    return { left: x, top: y, x, y, width, height, right: x + width, bottom: y + height };
  };
  w.IntersectionObserver = class {
    constructor(callback) {
      this.callback = callback;
    }
    observe(target) {
      queueMicrotask(() => this.callback([{ target, isIntersecting: true }]));
    }
    unobserve() {}
    disconnect() {}
  };
  w.matchMedia = () => ({ matches: false });
  // The overlay's shadow root is closed; the test keeps a handle to read it.
  let shadow;
  const attach = w.Element.prototype.attachShadow;
  w.Element.prototype.attachShadow = function (init) {
    shadow = attach.call(this, init);
    return shadow;
  };
  // Every listener the script adds, so the test can see what stays behind.
  const live = new Set();
  const ids = new WeakMap();
  let next = 0;
  const name = (target, type, fn, options) => {
    if (!ids.has(fn)) ids.set(fn, next++);
    const capture = typeof options === "boolean" ? options : !!options?.capture;
    return `${target === w ? "window" : "document"}:${type}:${capture}:${ids.get(fn)}`;
  };
  for (const target of [w, w.document]) {
    const add = target.addEventListener.bind(target);
    const remove = target.removeEventListener.bind(target);
    target.addEventListener = (type, fn, options) => {
      // jsdom registers listeners of its own through the same method.
      if (!new Error().stack.includes("/jsdom/lib/")) live.add(name(target, type, fn, options));
      return add(type, fn, options);
    };
    target.removeEventListener = (type, fn, options) => {
      live.delete(name(target, type, fn, options));
      return remove(type, fn, options);
    };
  }
  // The background's end of the port: a new one for each connection, as the
  // browser gives. Every message posted on any of them lands in `sent`, with
  // the connection it went over in `via`.
  const sent = [];
  const via = [];
  const ports = [];
  let listeners = { message: [], disconnect: [] };
  // A post the browser refuses, as Chromium refuses a message that is too large.
  let refuse = () => false;
  function openPort() {
    const own = { message: [], disconnect: [] };
    const port = {
      dead: false,
      listeners: own,
      postMessage: (message) => {
        if (port.dead) throw new Error("Attempting to use a disconnected port object");
        if (refuse(message)) throw new Error("Message length exceeded maximum allowed length.");
        sent.push(structuredClone(message));
        via.push(port);
      },
      disconnect() {},
      onMessage: { addListener: (fn) => own.message.push(fn) },
      onDisconnect: { addListener: (fn) => own.disconnect.push(fn) },
    };
    ports.push(port);
    listeners = own;
    return port;
  }
  let connects = 0;
  w.chrome = {
    runtime: {
      id: "ext",
      connect() {
        connects++;
        return openPort();
      },
      getURL: (path) => "chrome-extension://ext/" + path,
    },
  };
  const inject = () => w.eval(bundle);
  inject();
  const receive = (message) => listeners.message.forEach((fn) => fn(message));
  const frame = () => new Promise((r) => w.requestAnimationFrame(() => setTimeout(r, 0)));
  const settle = async (ms = 0) => {
    await frame();
    await new Promise((r) => setTimeout(r, ms));
    await frame();
  };
  const on = async (state = {}) => {
    receive({ kind: "state", on: true, paint: false, epoch: 1, ...state });
    receive({ kind: "index", index, epoch: 1 });
    await settle();
  };
  const hover = async (el) => {
    el.dispatchEvent(new w.MouseEvent("pointermove", { bubbles: true, composed: true }));
    await settle(150);
  };
  const key = (code, init = {}) => {
    const event = new w.KeyboardEvent("keydown", { bubbles: true, cancelable: true, code, ...init });
    w.document.body.dispatchEvent(event);
    return event;
  };
  const appMarkup = () => w.document.body.outerHTML;
  return {
    w,
    doc: w.document,
    sent,
    live,
    receive,
    inject,
    on,
    hover,
    key,
    settle,
    appMarkup,
    shadow: () => shadow,
    connects: () => connects,
    refuse: (test) => (refuse = test),
    drop: () => listeners.disconnect.forEach((fn) => fn()),
    via,
    ports,
    // The connection is lost, but the browser has not reported it yet.
    kill: (port) => (port.dead = true),
    // The browser reports the loss of this connection.
    report: (port) => port.listeners.disconnect.forEach((fn) => fn()),
  };
}

test("The page's clicks reach the page and its markup stays as it was", async () => {
  const p = page();
  let clicks = 0;
  p.doc.querySelector("#theme").addEventListener("click", () => clicks++);
  const before = p.appMarkup();
  await p.on();
  await p.hover(p.doc.querySelector("#theme"));
  assert.ok(p.shadow().querySelector(".fx-pop"), "hovering shows the popover");
  p.key("KeyP", { altKey: true, shiftKey: true });
  await p.settle();
  const click = new p.w.MouseEvent("click", { bubbles: true, cancelable: true });
  p.doc.querySelector("#theme").dispatchEvent(click);
  assert.equal(clicks, 1);
  assert.equal(click.defaultPrevented, false);
  // Only the overlay's own host was added, at the end of <html>.
  assert.equal(p.appMarkup(), before);
  const host = p.doc.documentElement.lastElementChild;
  assert.equal(host.localName, "facet-inspect");
  assert.equal(host.style.getPropertyValue("pointer-events"), "none");
  assert.equal(host.style.getPropertyPriority("pointer-events"), "important");
});

test("Alt+Shift+F pins the popover as a panel and Escape releases it, without cancelling either key", async () => {
  const p = page();
  await p.on();
  await p.hover(p.doc.querySelector("#theme"));
  const pin = p.key("KeyF", { altKey: true, shiftKey: true });
  assert.equal(pin.defaultPrevented, false);
  const iframe = p.shadow().querySelector(".fx-frame iframe");
  assert.match(iframe.src, /^chrome-extension:\/\/ext\/panel\.html#/);
  const open = p.sent.find((m) => m.kind === "panel-open");
  assert.equal(open.payload.info.feature.id, "demo/look/switch");
  assert.equal(open.payload.info.el, undefined, "no element reference leaves the page");
  const escape = p.key("Escape", { key: "Escape" });
  assert.equal(escape.defaultPrevented, false);
  assert.equal(p.shadow().querySelector(".fx-frame"), null);
  assert.deepEqual(p.sent.at(-1), { kind: "panel-close", token: open.token });
});

test("Paint mode outlines marked and unmapped elements in one style each and counts them", async () => {
  const p = page();
  await p.on();
  p.key("KeyP", { altKey: true, shiftKey: true });
  await p.settle();
  assert.deepEqual(p.sent.at(-1), { kind: "paint", paint: true });
  const tones = () => [...p.shadow().querySelectorAll(".fx-layer .fx-box")].map((b) => b.dataset.tone).sort();
  // A reference to a record the index lacks counts as unmapped.
  assert.deepEqual(tones(), ["mark", "none", "none"]);
  const counts = [...p.shadow().querySelectorAll(".fx-legend .n")].map((n) => n.textContent);
  assert.deepEqual(counts, ["1", "2"]);
  assert.equal(p.shadow().querySelector(".fx-chip"), null, "no state chips");
  // A legend row shows only its kind.
  p.shadow().querySelector('.fx-legend [data-filter="none"]').click();
  await p.settle();
  assert.deepEqual(tones(), ["none", "none"]);
  p.shadow().querySelector('.fx-legend [data-filter="mark"]').click();
  await p.settle();
  assert.deepEqual(tones(), ["mark"]);
});

test("Turning off removes the overlay and every listener it added", async () => {
  const p = page();
  const before = new Set(p.live);
  await p.on({ paint: true });
  assert.ok(p.live.size > before.size);
  p.receive({ kind: "state", on: false, paint: false, epoch: 1 });
  await p.settle();
  assert.deepEqual([...p.live], [...before]);
  assert.equal(p.doc.querySelector("facet-inspect"), null);
  await p.hover(p.doc.querySelector("#theme"));
  assert.equal(p.doc.querySelector("facet-inspect"), null);
});

test("An index of an earlier pairing is dropped, and a removed host is drawn again", async () => {
  const p = page();
  await p.on();
  // The background started a new pairing generation: the old index goes.
  p.receive({ kind: "state", on: true, paint: false, epoch: 2 });
  p.receive({ kind: "index", index, epoch: 1 });
  await p.hover(p.doc.querySelector("#theme"));
  assert.equal(p.shadow().querySelector(".fx-pop"), null, "a late index of the old pairing is ignored");
  assert.deepEqual(p.sent.at(-1), { kind: "load" });
  p.receive({ kind: "index", index, epoch: 2 });
  await p.settle();
  // An app that renders <html> again removes the host; the overlay comes back.
  p.doc.querySelector("facet-inspect").remove();
  await p.hover(p.doc.querySelector("#theme"));
  assert.ok(p.doc.querySelector("facet-inspect"));
  assert.ok(p.shadow().querySelector(".fx-pop"));
});

test("A lost connection closes a pinned panel, and injecting again connects the running overlay", async () => {
  const p = page();
  await p.on();
  await p.hover(p.doc.querySelector("#theme"));
  p.key("KeyF", { altKey: true, shiftKey: true });
  assert.ok(p.shadow().querySelector(".fx-frame"));
  const sent = p.sent.length;
  p.drop();
  assert.equal(p.shadow().querySelector(".fx-frame"), null);
  assert.equal(p.sent.length, sent, "nothing is sent over a closed connection");
  const connects = p.connects();
  p.inject();
  assert.equal(p.connects(), connects + 1);
  assert.equal(p.doc.querySelectorAll("facet-inspect").length, 1, "no second overlay");
  assert.equal(p.sent.at(-1).kind, "hello");
});

test("Painting after the background stopped connects again and says the page paints", async () => {
  const p = page();
  await p.on();
  p.drop();
  const sent = p.sent.length;
  p.key("KeyP", { altKey: true, shiftKey: true });
  await p.settle();
  assert.deepEqual(p.sent.slice(sent), [
    { kind: "hello", paint: true },
    { kind: "paint", paint: true },
  ]);
  // The state the restarted background answers with keeps the page painting
  // and, in the same generation, its index.
  p.receive({ kind: "state", on: true, paint: true, epoch: 1 });
  await p.settle();
  assert.ok(p.shadow().querySelector(".fx-legend:not([hidden])"), "the legend stays");
  assert.ok(p.shadow().querySelectorAll('.fx-box[data-tone="mark"]').length > 0, "marked elements stay outlined");
});

test("The popover keeps clear of the tooltip the page shows for the element", async () => {
  const p = page();
  await p.on();
  const tip = p.doc.createElement("div");
  tip.setAttribute("role", "tooltip");
  tip.dataset.rect = "20,44,90,26";
  p.doc.body.append(tip);
  await p.hover(p.doc.querySelector("#theme"));
  const pop = p.shadow().querySelector(".fx-pop");
  // The button ends at 40, its tooltip at 70; the popover starts below both.
  assert.equal(pop.style.top, "80px");
  tip.remove();
  await p.settle(300);
  assert.equal(pop.style.top, "50px");
});

test("Open in Atlas lays the reader over the page, and Escape leads back", async () => {
  const p = page();
  await p.on({ paint: true });
  await p.hover(p.doc.querySelector("#theme"));
  p.key("KeyF", { altKey: true, shiftKey: true });
  p.receive({ kind: "layer-open", token: "L1" });
  await p.settle();
  const frame = p.shadow().querySelector(".fx-readerframe iframe");
  assert.equal(frame.src, "chrome-extension://ext/layer.html#L1");
  assert.equal(p.shadow().querySelector(".fx-frame"), null, "the pinned panel gave way");
  assert.equal(p.shadow().querySelectorAll(".fx-layer .fx-box").length, 0, "no outlines under the reader");
  assert.equal(p.shadow().querySelector(".fx-legend").hidden, true);
  p.key("Escape", { key: "Escape" });
  await p.settle();
  assert.equal(p.shadow().querySelector(".fx-readerframe"), null);
  assert.deepEqual(p.sent.at(-1), { kind: "layer-close", token: "L1" });
  assert.ok(p.shadow().querySelectorAll(".fx-layer .fx-box").length > 0, "the page's outlines are back");
});

test("A disconnected account's state drops the index, the panel and the reader layer", async () => {
  const p = page();
  await p.on({ paint: true });
  await p.hover(p.doc.querySelector("#theme"));
  p.key("KeyF", { altKey: true, shiftKey: true });
  p.receive({ kind: "layer-open", token: "L1" });
  await p.settle();
  assert.ok(p.shadow().querySelector(".fx-readerframe"));
  // The background turned the tab off in a new generation.
  p.receive({ kind: "state", on: false, paint: false, epoch: 2 });
  await p.settle();
  assert.equal(p.doc.querySelector("facet-inspect"), null, "popover, panel and layer are gone");
  // Turned on again in that generation, the page has no index until it loads one.
  p.receive({ kind: "state", on: true, paint: false, epoch: 2 });
  await p.hover(p.doc.querySelector("#theme"));
  assert.equal(p.shadow().querySelector(".fx-pop"), null, "the old records are not shown");
  assert.deepEqual(p.sent.at(-1), { kind: "load" });
});

test("Opaque tokens show the record the background names for them, and only the tokens the page shows are asked", async () => {
  const token = "fref_3q2-7w8kQYKJc9tUEdXv7A";
  const unknown = "fref_" + "A".repeat(22);
  const markup = PAGE.replace(`${REF}="demo/look/switch#switch"`, `${REF}="${token}"`)
    .replace(`${REF}="demo/look/gone"`, `${REF}="${unknown}"`)
    .replace(
      '<button id="plain"',
      `<button id="spare-bits" ${REF}="${token.slice(0, -1)}B" data-rect="300,10,80,30">A</button>` +
        `<button id="short" ${REF}="fref_short" data-rect="400,10,80,30">B</button><button id="plain"`,
    );
  const p = page(markup);
  const before = p.appMarkup();
  await p.on({ paint: true });
  // Only well-formed tokens are asked, once each, for this generation.
  const asked = p.sent.filter((m) => m.kind === "targets");
  assert.deepEqual(asked, [{ kind: "targets", tokens: [token, unknown], epoch: 1 }]);
  const legend = () => [...p.shadow().querySelectorAll(".fx-legend .n")].map((n) => n.textContent);
  assert.deepEqual(legend(), ["0", "5"], "unanswered tokens are unmapped");
  await p.hover(p.doc.querySelector("#theme"));
  assert.equal(p.shadow().querySelector(".fx-pop"), null);

  // A late answer of an earlier generation is ignored.
  p.receive({ kind: "targets", tokens: [token], targets: { [token]: "demo/look/switch#switch" }, epoch: 0 });
  await p.settle();
  assert.deepEqual(legend(), ["0", "5"]);

  p.receive({ kind: "targets", tokens: [token, unknown], targets: { [token]: "demo/look/switch#switch" }, epoch: 1 });
  await p.settle();
  // Malformed and unknown tokens stay unmapped; nothing failed.
  assert.deepEqual(legend(), ["1", "4"]);
  await p.hover(p.doc.querySelector("#theme"));
  assert.match(p.shadow().querySelector(".fx-pop").textContent, /Switch between light and dark/);
  assert.match(p.shadow().querySelector(".fx-pop").textContent, new RegExp(token));
  p.key("KeyF", { altKey: true, shiftKey: true });
  const open = p.sent.find((m) => m.kind === "panel-open");
  assert.equal(open.payload.info.value, token);
  assert.equal(open.payload.info.target, "demo/look/switch#switch", "the reader marks the scenarios it stands for");
  p.key("Escape", { key: "Escape" });
  // The page's markup still carries only the token.
  assert.equal(p.appMarkup(), before);
  assert.doesNotMatch(p.doc.documentElement.outerHTML, /demo\/look\/switch#switch/);
  await p.hover(p.doc.querySelector("#theme"));
  assert.ok(p.shadow().querySelector(".fx-pop"));

  // An index read again in the same generation may come from another map:
  // the page asks again and shows nothing it was told for the old one.
  p.receive({ kind: "index", index, epoch: 1 });
  await p.settle();
  assert.deepEqual(p.sent.filter((m) => m.kind === "targets").at(-1), { kind: "targets", tokens: [token, unknown], epoch: 1 });
  assert.deepEqual(legend(), ["0", "5"]);
  p.receive({ kind: "targets", tokens: [token, unknown], targets: { [token]: "demo/look/switch#switch" }, epoch: 1 });
  await p.settle();
  assert.deepEqual(legend(), ["1", "4"]);

  // A disconnect turns the tab off in a new generation: the answers go with
  // the index, and the page asks again for the next one.
  p.receive({ kind: "state", on: false, paint: false, epoch: 2 });
  p.receive({ kind: "state", on: true, paint: true, epoch: 2 });
  p.receive({ kind: "index", index, epoch: 2 });
  await p.settle();
  assert.deepEqual(p.sent.filter((m) => m.kind === "targets").at(-1), { kind: "targets", tokens: [token, unknown], epoch: 2 });
  assert.deepEqual(legend(), ["0", "5"]);
  await p.hover(p.doc.querySelector("#plain"));
  await p.hover(p.doc.querySelector("#theme"));
  assert.equal(p.shadow().querySelector(".fx-pop"), null);
});

test("A padded token resolves once answered, and a question the lost connection left open is asked again", async () => {
  const token = "fref_3q2-7w8kQYKJc9tUEdXv7A";
  const p = page(PAGE.replace(`${REF}="demo/look/switch#switch"`, `${REF}="  ${token}\t"`));
  await p.on({ paint: true });
  const questions = () => p.sent.filter((m) => m.kind === "targets");
  assert.deepEqual(questions(), [{ kind: "targets", tokens: [token], epoch: 1 }]);
  // The background stopped before it answered: the page asks again when it
  // connects again, without a reload.
  p.drop();
  p.inject();
  await p.settle();
  assert.deepEqual(questions().at(-1), { kind: "targets", tokens: [token], epoch: 1 });
  assert.equal(questions().length, 2);
  p.receive({ kind: "targets", tokens: [token], targets: { [token]: "demo/look/switch#switch" }, epoch: 1 });
  await p.settle();
  await p.hover(p.doc.querySelector("#theme"));
  assert.match(p.shadow().querySelector(".fx-pop").textContent, /Switch between light and dark/);
  // An answered token is not asked again on the next connection.
  p.drop();
  p.inject();
  await p.settle();
  assert.equal(questions().length, 2);
});

test("A question left open on a connection replaced before it reported its loss is asked again on the new one, once", async () => {
  const token = "fref_3q2-7w8kQYKJc9tUEdXv7A";
  const p = page(PAGE.replace(`${REF}="demo/look/switch#switch"`, `${REF}="${token}"`));
  await p.on({ paint: true });
  const [first] = p.ports;
  const questions = () => p.sent.map((m, i) => [m, p.via[i]]).filter(([m]) => m.kind === "targets");
  assert.deepEqual(
    questions().map(([m]) => m),
    [{ kind: "targets", tokens: [token], epoch: 1 }],
  );
  assert.equal(questions()[0][1], first);
  // The background goes away before it answers. The page posts before the
  // browser reports the loss, so send() replaces the connection first.
  p.kill(first);
  p.key("KeyP", { altKey: true, shiftKey: true });
  await p.settle();
  assert.equal(p.ports.length, 2);
  const second = p.ports[1];
  assert.equal(questions().length, 1, "the new connection holds the question for open");
  // Only then does the old connection report its loss.
  p.report(first);
  await p.settle();
  assert.equal(questions().length, 2);
  assert.deepEqual(questions()[1], [{ kind: "targets", tokens: [token], epoch: 1 }, second]);
  // A second report of the same loss asks nothing more.
  p.report(first);
  await p.settle();
  assert.equal(questions().length, 2);
  p.receive({ kind: "targets", tokens: [token], targets: { [token]: "demo/look/switch#switch" }, epoch: 1 });
  await p.settle();
  await p.hover(p.doc.querySelector("#theme"));
  assert.match(p.shadow().querySelector(".fx-pop").textContent, /Switch between light and dark/);
  assert.equal(p.ports.length, 2, "no further connection was opened");
});

/* --- reading a local facet ui --- */

const encoder = new TextEncoder();
// A response whose body hands out `chunk()` on every read until cancelled.
function streaming(chunk, log) {
  return {
    ok: true,
    status: 200,
    body: new ReadableStream({
      async pull(controller) {
        await new Promise((r) => setImmediate(r));
        const next = chunk(log.reads++);
        if (next === null) return controller.close();
        if (next !== undefined) controller.enqueue(encoder.encode(next));
      },
      cancel() {
        log.cancelled = true;
      },
    }),
  };
}
const fakeTimers = () => {
  const timers = {
    pending: [],
    setTimeout(fn, ms) {
      timers.pending.push({ fn, ms });
      return timers.pending.length;
    },
    clearTimeout(id) {
      if (timers.pending[id - 1]) timers.pending[id - 1].fn = null;
    },
  };
  return timers;
};
// Waits turn by turn for a condition; a read that never gets there fails the
// test instead of holding it.
async function until(condition, what) {
  for (let turn = 0; !condition(); turn++) {
    if (turn > 5000) assert.fail(`never happened: ${what}`);
    await new Promise((r) => setImmediate(r));
  }
}
const STATE = JSON.stringify({ name: "app", instance: "a".repeat(32) });

test("A local corpus stream that never says ready ends at the deadline", async () => {
  const log = { reads: 0 };
  const signals = [];
  const timers = fakeTimers();
  const read = readLocalFacet({
    language: "en",
    timers,
    async fetch(path, { signal }) {
      signals.push(signal);
      if (path === "/api/repo/state") return streaming((i) => (i ? null : STATE), { reads: 0 });
      // Progress for longer than the test waits; a read without a deadline
      // would run into the stream's end instead.
      return streaming((i) => (i < 500 ? "event: progress\ndata: {}\n\n" : null), log);
    },
  });
  await until(() => log.reads >= 20, "20 chunks read");
  assert.deepEqual(timers.pending.map((t) => t.ms), [LOCAL_READ_MS]);
  timers.pending[0]?.fn();
  await assert.rejects(read, /did not finish sending its records within 120 seconds/);
  assert.equal(log.cancelled, true, "the stream is cancelled");
  assert.ok(signals.every((s) => s.aborted), "and its fetch aborted");
});

test("A local corpus stream past the byte limit ends there, before it is parsed", async () => {
  const log = { reads: 0 };
  const read = readLocalFacet({
    language: "en",
    timers: fakeTimers(),
    maxBytes: 4096,
    async fetch(path) {
      if (path === "/api/repo/state") return streaming((i) => (i ? null : STATE), { reads: 0 });
      // One ready event far longer than the limit; without it the parser would
      // read to the event's end.
      return streaming((i) => (i === 0 ? "event: ready\ndata: " : i < 40 ? "x".repeat(512) : i === 40 ? "\n\n" : null), log);
    },
  });
  await assert.rejects(read, /sent more than 0 MiB/);
  assert.equal(log.cancelled, true);
  assert.ok(log.reads < 12, `stopped after ${log.reads} chunks`);
});

test("A local read within its limits returns the state and the ready corpus", async () => {
  const corpus = { records: { "a.yaml": "id: a" } };
  const timers = fakeTimers();
  const data = await readLocalFacet({
    timers,
    async fetch(path) {
      if (path === "/api/repo/state") return streaming((i) => (i ? null : STATE), { reads: 0 });
      return streaming(
        (i) => [`event: progress\ndata: {}\n\n`, `event: ready\ndata: ${JSON.stringify(corpus)}\n\n`][i],
        { reads: 0 },
      );
    },
  });
  assert.deepEqual(data, { repo: JSON.parse(STATE), corpus });
  assert.equal(timers.pending[0].fn, null, "the deadline is cleared");
  // A read within the budget still fits Chromium's 64 MiB message limit.
  assert.ok(LOCAL_READ_BYTES <= 48 * 1024 * 1024);
});

test("The page reports a local read that exceeds the read limit to the background", async () => {
  const p = page();
  p.w.TextDecoder = TextDecoder;
  const log = { reads: 0 };
  const mib = "x".repeat(1024 * 1024);
  p.w.fetch = async (path) =>
    path === "/api/repo/state"
      ? streaming((i) => (i ? null : STATE), { reads: 0 })
      : streaming((i) => (i === 0 ? "event: ready\ndata: " : i < 60 ? mib : i === 60 ? "\n\n" : null), log);
  p.receive({ kind: "need-local" });
  await until(() => p.sent.some((m) => m.kind === "local-failed"), "the page reports the failed read");
  assert.deepEqual(p.sent.at(-1), {
    kind: "local-failed",
    message: "The local facet ui sent more than 48 MiB.",
  });
  assert.equal(log.cancelled, true);
  assert.ok(log.reads <= 50, `stopped after ${log.reads} chunks`);
});

test("The page ends a local read that never finishes after two minutes", async () => {
  const p = page();
  p.w.TextDecoder = TextDecoder;
  // The page's clock: only the read's deadline is held back to fire by hand.
  const setTimeout = p.w.setTimeout.bind(p.w);
  let deadline;
  p.w.setTimeout = (fn, ms, ...rest) => (ms === 120000 ? ((deadline = fn), -1) : setTimeout(fn, ms, ...rest));
  const log = { reads: 0 };
  p.w.fetch = async (path) =>
    path === "/api/repo/state"
      ? streaming((i) => (i ? null : STATE), { reads: 0 })
      : streaming((i) => (i < 500 ? "event: progress\ndata: {}\n\n" : null), log);
  p.receive({ kind: "need-local" });
  await until(() => log.reads >= 10 || p.sent.some((m) => m.kind === "local-failed"), "10 chunks read");
  assert.ok(deadline, "the read set a two-minute deadline");
  deadline?.();
  await until(() => p.sent.some((m) => m.kind === "local-failed"), "the page reports the failed read");
  assert.match(p.sent.at(-1).message, /did not finish sending its records within 120 seconds/);
  assert.equal(log.cancelled, true);
});

test("Records the extension message cannot carry are reported as a failed read", async () => {
  const p = page();
  p.w.TextDecoder = TextDecoder;
  const corpus = { records: { "a.yaml": "id: a" } };
  p.w.fetch = async (path) =>
    path === "/api/repo/state"
      ? streaming((i) => (i ? null : STATE), { reads: 0 })
      : streaming((i) => (i ? null : `event: ready\ndata: ${JSON.stringify(corpus)}\n\n`), { reads: 0 });
  p.refuse((message) => message.kind === "local");
  p.receive({ kind: "need-local" });
  await until(() => p.sent.some((m) => m.kind === "local-failed"), "the page reports the refused post");
  assert.deepEqual(p.sent.at(-1), {
    kind: "local-failed",
    message: "The records of the local facet ui are too large to pass to the extension.",
  });
});
