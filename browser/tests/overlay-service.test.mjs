import test from "node:test";
import assert from "node:assert/strict";
import {
  installOverlay,
  linkTemplates,
  originPattern,
  pageOrigin,
  validPairing,
} from "../overlay/service.mjs";
import { resolveRef } from "../overlay/model.mjs";

const COMMIT = "b".repeat(40);
const record = `schema_version: "0.1"
id: demo/look/switch
lifecycle: active
intent:
  summary: Switch.
contract:
  scenarios:
    - id: switch
      statement: |
        Given light mode
        When the reader presses the switch
        Then Atlas is dark
verification:
  unit_tests:
    - id: src/switch.spec.tsx::turns dark
      proves: [switch]
`;

const event = () => ({
  listeners: [],
  addListener(fn) {
    this.listeners.push(fn);
  },
  emit(...args) {
    return Promise.all(this.listeners.map((fn) => fn(...args)));
  },
});

// One end of a runtime port; `peer.sent` records what the background posted.
function port(name, sender) {
  const p = {
    name,
    sender,
    sent: [],
    disconnected: false,
    onMessage: event(),
    onDisconnect: event(),
    postMessage(message) {
      p.sent.push(structuredClone(message));
    },
    disconnect() {
      p.disconnected = true;
    },
    async send(message) {
      await p.onMessage.emit(message);
      await new Promise((r) => setTimeout(r, 0));
    },
  };
  return p;
}

function fixture({ granted = true, injectable = true, snapshot, storage, privateRead = () => false, facetrc } = {}) {
  // A restarted background is a new fixture over the storage of the old one.
  const local = storage?.local ?? {};
  const session = storage?.session ?? {};
  const registered = [];
  const injected = [];
  const created = [];
  const badges = new Map();
  const tabs = new Map([
    [3, { id: 3, url: "https://app.example.com/page" }],
    [5, { id: 5, url: "https://shop.example.com/page" }],
    [6, { id: 6, url: "http://localhost:7777/" }],
  ]);
  const area = (data) => ({
    async get(key) {
      return structuredClone(key === null ? data : { [key]: data[key] });
    },
    async set(values) {
      Object.assign(data, structuredClone(values));
    },
    async remove(key) {
      delete data[key];
    },
  });
  const api = {
    // Chromium names the dynamic id of web-accessible pages in getURL, while
    // the pages themselves report the static one.
    runtime: { id: "x", onConnect: event(), getURL: (p) => "chrome-extension://dynamic/" + p },
    storage: { local: area(local), session: area(session) },
    action: {
      async setBadgeText({ tabId, text }) {
        if (tabId !== undefined) badges.set(tabId, { ...badges.get(tabId), text });
      },
      async setBadgeBackgroundColor() {},
      async setIcon({ tabId, imageData }) {
        if (tabId !== undefined) badges.set(tabId, { ...badges.get(tabId), icon: imageData[16] });
      },
    },
    tabs: {
      onRemoved: event(),
      onUpdated: event(),
      async get(id) {
        return { ...tabs.get(id) };
      },
      async create(properties) {
        created.push(properties);
        return { id: 99, ...properties };
      },
    },
    permissions: { contains: async () => granted },
    scripting: {
      async getRegisteredContentScripts({ ids }) {
        return registered.filter((r) => ids.includes(r.id));
      },
      async registerContentScripts(list) {
        registered.push(...list);
      },
      async unregisterContentScripts({ ids }) {
        for (const id of ids) registered.splice(registered.findIndex((r) => r.id === id), 1);
      },
      async executeScript(details) {
        if (!injectable) throw new Error("Cannot access contents of the page");
        injected.push(details);
      },
    },
    commands: { onCommand: event() },
  };
  const reads = [];
  const scans = [];
  const readers = { open: [], closed: [] };
  const overlay = installOverlay(api, {
    async openReader(options) {
      readers.open.push(options);
      return "s" + readers.open.length;
    },
    async closeReader(session) {
      readers.closed.push(session);
    },
    async loadSnapshot(target, markPrivate) {
      reads.push(target);
      // A read with an account marks itself private, as the background does.
      if (privateRead(target)) await markPrivate();
      if (snapshot) return snapshot(target);
      return { commit: COMMIT, registry: "", files: [] };
    },
    async scan(input) {
      scans.push(input);
      return {
        corpus: {
          records: { "docs/facets/features/demo/look/switch.yaml": record },
          scan: { anchors: {}, surfaces: [] },
          ...(facetrc ? { facetrc } : {}),
        },
      };
    },
  });
  const connect = (p) => api.runtime.onConnect.emit(p);
  return { api, overlay, local, session, registered, injected, created, reads, scans, connect, badges, tabs, readers };
}

const content = (tab = 3, frameId = 0, url = "https://app.example.com/page") =>
  port("facet-overlay", { tab: { id: tab }, frameId, url });
const popup = () => port("facet-overlay-popup", { url: "chrome-extension://x/popup.html" });

test("Pairing is explicit per origin and validated", () => {
  assert.equal(pageOrigin("https://app.example.com/a?b"), "https://app.example.com");
  assert.equal(pageOrigin("http://localhost:7777/x"), "http://localhost:7777");
  assert.equal(pageOrigin("http://app.example.com/"), null);
  assert.equal(pageOrigin("chrome://extensions"), null);
  assert.equal(originPattern("http://127.0.0.1:7777"), "http://127.0.0.1/*");
  assert.deepEqual(
    validPairing("https://app.example.com", {
      provider: "github",
      repo: " org/app ",
      registry: "web",
      ref: "main",
      always: "yes",
    }),
    { provider: "github", repo: "org/app", registry: "web", ref: "main", always: false },
  );
  assert.throws(() => validPairing("https://app.example.com", { provider: "local" }));
  assert.deepEqual(validPairing("http://localhost:7777", { provider: "local", always: true }), {
    provider: "local",
    always: true,
  });
  for (const bad of [
    { provider: "github", repo: "org" },
    { provider: "github", repo: "org/app", ref: "main;rm" },
    { provider: "github", repo: "org/app", registry: "a b" },
    { provider: "bitbucket", repo: "org/app" },
  ])
    assert.throws(() => validPairing("https://app.example.com", bad), JSON.stringify(bad));
});

test("Open in Atlas and the source link point at the paired repository and commit", () => {
  const github = linkTemplates("https://app.example.com", { provider: "github", repo: "org/app" }, COMMIT, "web");
  assert.equal(
    github.atlasTemplate,
    `https://github.com/org/app?facet-ref=${COMMIT}&facet-registry=web#facet-atlas{route}`,
  );
  assert.equal(github.sourceTemplate, `https://github.com/org/app/blob/${COMMIT}/{path}#L{line}`);
  const gitlab = linkTemplates(
    "https://app.example.com",
    { provider: "gitlab", repo: "g/s/app", instance: "https://git.example.com" },
    COMMIT,
  );
  assert.equal(gitlab.sourceTemplate, `https://git.example.com/g/s/app/-/blob/${COMMIT}/{path}#L{line}`);
  assert.equal(linkTemplates("http://localhost:7777", { provider: "local" }).atlasTemplate, "http://localhost:7777{route}");
});

test("Pairing from the popup turns the overlay on and registers it only when always on", async () => {
  const f = fixture();
  const p = popup();
  await f.connect(p);
  await p.send({ kind: "pair", tab: 3, pairing: { provider: "github", repo: "org/app", always: true } });
  const state = p.sent.at(-1);
  assert.equal(state.kind, "popup-state");
  assert.equal(state.on, true);
  assert.equal(state.pairing.repo, "org/app");
  assert.deepEqual(f.registered.map((r) => r.matches), [["https://app.example.com/*"]]);
  assert.equal(f.injected.length, 1, "the running tab gets the script now");

  await p.send({ kind: "unpair", tab: 3 });
  assert.equal(p.sent.at(-1).pairing, null);
  assert.equal(f.registered.length, 0);

  const refused = fixture({ granted: false });
  const q = popup();
  await refused.connect(q);
  await q.send({ kind: "pair", tab: 3, pairing: { provider: "github", repo: "org/app", always: true } });
  assert.equal(q.sent.at(-1).kind, "popup-error");
  assert.equal(refused.registered.length, 0);

  const stranger = port("facet-overlay-popup", { url: "https://app.example.com/popup.html" });
  await f.connect(stranger);
  assert.equal(stranger.disconnected, true);
});

test("The page receives an index, never the corpus, and only from its own top frame", async () => {
  const f = fixture();
  const p = popup();
  await f.connect(p);
  await p.send({ kind: "pair", tab: 3, pairing: { provider: "github", repo: "org/app" } });
  const frame = content(3, 2);
  await f.connect(frame);
  assert.equal(frame.disconnected, true, "a subframe gets nothing");

  const page = content();
  await f.connect(page);
  await page.send({ kind: "hello" });
  assert.deepEqual(page.sent.at(-1), { kind: "state", on: true, paint: false, epoch: 1 });
  await page.send({ kind: "load" });
  const message = page.sent.at(-1);
  assert.equal(message.kind, "index");
  assert.ok(!JSON.stringify(message).includes("schema_version"));
  assert.equal(message.index.meta.commit, COMMIT);
  assert.equal(f.reads[0].ref, "", "the pairing's ref is read");

  // Another tab of the same origin starts off unless the pairing is always on.
  const other = content(4);
  await f.connect(other);
  await other.send({ kind: "hello" });
  assert.deepEqual(other.sent.at(-1), { kind: "state", on: false, paint: false, epoch: 0 });
  await other.send({ kind: "load" });
  assert.equal(other.sent.length, 1, "an off tab gets no index");

  // A second load is served from the shared index.
  await page.send({ kind: "load" });
  assert.equal(f.reads.length, 1);

  // The index names no build and carries no test results.
  const { meta } = page.sent.at(-1).index;
  for (const key of ["build", "freshness", "reportHead", "runners"]) assert.ok(!(key in meta), key);
});

test("A pinned panel talks only to the tab that opened it and opens the record in Atlas", async () => {
  const f = fixture();
  const p = popup();
  await f.connect(p);
  await p.send({ kind: "pair", tab: 3, pairing: { provider: "github", repo: "org/app" } });
  const page = content();
  await f.connect(page);
  await page.send({ kind: "hello" });
  await page.send({ kind: "load" });
  await page.send({
    kind: "panel-open",
    token: "t1",
    payload: { info: { feature: { id: "demo/look/switch" } } },
  });

  const intruder = port("facet-overlay-panel", { tab: { id: 8 }, url: "chrome-extension://x/panel.html#t1" });
  await f.connect(intruder);
  await intruder.send({ kind: "panel-hello", token: "t1" });
  assert.equal(intruder.disconnected, true);
  assert.equal(intruder.sent.length, 0);

  const panel = port("facet-overlay-panel", { tab: { id: 3 }, url: "chrome-extension://x/panel.html#t1" });
  await f.connect(panel);
  await panel.send({ kind: "panel-hello", token: "t1" });
  assert.equal(panel.sent[0].kind, "panel-data");
  // The panel gets the record's facts from the background's corpus, and
  // nothing about the test the record names.
  assert.deepEqual(panel.sent[0].payload.facts, [
    { kind: "lifecycle", value: "active" },
    { kind: "scenarios", count: 1 },
  ]);
  await panel.send({ kind: "panel-size", token: "t1", height: 1e9 });
  assert.deepEqual(page.sent.at(-1), { kind: "panel-size", token: "t1", height: 4000 });
  await panel.send({ kind: "panel-unpin", token: "t1" });
  assert.deepEqual(page.sent.at(-1), { kind: "panel-unpin", token: "t1" });
});

test("Open in Atlas shows the record in a reader layer over the page and closes it again", async () => {
  const f = fixture({ privateRead: () => true });
  const p = popup();
  await f.connect(p);
  await p.send({ kind: "pair", tab: 3, pairing: { provider: "github", repo: "org/app" } });
  const page = await pageOn(f);
  await page.send({ kind: "load" });
  const info = { feature: { id: "demo/look/switch" }, value: "demo/look/switch#switch" };
  await page.send({ kind: "panel-open", token: "t1", payload: { info, theme: "dark", language: "de" } });
  const panel = port("facet-overlay-panel", { tab: { id: 3 }, url: "chrome-extension://x/panel.html#t1" });
  await f.connect(panel);
  await panel.send({ kind: "panel-hello", token: "t1" });
  await panel.send({ kind: "open-atlas", token: "t1" });
  assert.deepEqual(f.created, [], "no new tab");
  // The reader gets the corpus the overlay read for this pairing, in this tab.
  const [opened] = f.readers.open;
  assert.equal(opened.tab, 3);
  assert.equal(opened.route, "/record/demo/look/switch");
  assert.ok(opened.corpus.records);
  assert.deepEqual(opened.target, { provider: "github", repo: "org/app", registry: "", ref: COMMIT });
  const { token } = page.sent.at(-1);
  assert.equal(page.sent.at(-1).kind, "layer-open");

  const elsewhere = port("facet-overlay-layer", { tab: { id: 8 }, url: "chrome-extension://x/layer.html#" + token });
  await f.connect(elsewhere);
  await elsewhere.send({ kind: "layer-hello", token });
  assert.equal(elsewhere.disconnected, true);
  const layer = port("facet-overlay-layer", { tab: { id: 3 }, url: "chrome-extension://x/layer.html#" + token });
  await f.connect(layer);
  await layer.send({ kind: "layer-hello", token });
  const { payload } = layer.sent[0];
  assert.equal(
    payload.reader,
    "chrome-extension://dynamic/reader.html?session=s1&facet-inspect=demo%2Flook%2Fswitch%23switch#/record/demo/look/switch",
  );
  assert.equal(payload.repo, "org/app");
  assert.equal(payload.commit, COMMIT);
  assert.equal(payload.language, "de");
  await layer.send({ kind: "layer-close", token });
  assert.deepEqual(f.readers.closed, ["s1"]);
  assert.deepEqual(page.sent.at(-1), { kind: "layer-close", token });

  // A fact opens the record at its section; an unknown section is ignored.
  await panel.send({ kind: "open-atlas", token: "t1", section: "knowledge" });
  assert.equal(f.readers.open.at(-1).route, "/record/demo/look/switch/-/knowledge");
  const sectionLayer = port("facet-overlay-layer", { tab: { id: 3 }, url: "chrome-extension://x/layer.html#" + page.sent.at(-1).token });
  await f.connect(sectionLayer);
  await sectionLayer.send({ kind: "layer-hello", token: page.sent.at(-1).token });
  assert.equal(
    sectionLayer.sent[0].payload.reader,
    "chrome-extension://dynamic/reader.html?session=s2#/record/demo/look/switch/-/knowledge",
    "the section opens without the scenario marks that would scroll past it",
  );
  await panel.send({ kind: "open-atlas", token: "t1", section: "../settings" });
  assert.equal(f.readers.open.at(-1).route, "/record/demo/look/switch");

  // Disconnecting the account that read the records ends what shows them:
  // the open reader layers close, the panel goes and the page turns off in a
  // new generation, so it drops its index.
  const generation = page.sent.findLast((m) => m.kind === "state").epoch;
  const readerCount = f.readers.open.length;
  await f.overlay.clearPrivate("github");
  assert.deepEqual(f.readers.closed, ["s1", "s2", "s3"]);
  assert.equal(panel.disconnected, true, "the panel closes");
  const state = page.sent.at(-1);
  assert.equal(state.kind, "state");
  assert.equal(state.on, false);
  assert.ok(state.epoch > generation, "the page drops the index it holds");
  assert.deepEqual(
    page.sent.filter((m) => m.kind === "layer-close").map((m) => m.token).slice(-2),
    [sectionLayer.sent[0].token, page.sent.findLast((m) => m.kind === "layer-open").token],
  );
  // The closed panel opens nothing, neither in the page nor in a new tab.
  await panel.send({ kind: "open-atlas", token: "t1" });
  assert.equal(f.readers.open.length, readerCount);
  assert.deepEqual(f.created, []);
});

test("The shortcuts turn the overlay on, then pin and paint", async () => {
  const f = fixture();
  const p = popup();
  await f.connect(p);
  await p.send({ kind: "pair", tab: 3, pairing: { provider: "github", repo: "org/app" } });
  await p.send({ kind: "toggle", tab: 3, on: false });
  assert.equal(p.sent.at(-1).on, false);
  const tab = { id: 3, url: "https://app.example.com/page" };
  await f.api.commands.onCommand.emit("toggle-overlay", tab);
  assert.equal(f.session["facet-overlay-tab:3"].on, true);
  const page = content();
  await f.connect(page);
  await page.send({ kind: "hello" });
  await f.api.commands.onCommand.emit("toggle-overlay", tab);
  assert.deepEqual(page.sent.at(-1), { kind: "command", name: "toggle-pin" });
  await f.api.commands.onCommand.emit("paint-page", tab);
  assert.deepEqual(page.sent.at(-1), { kind: "command", name: "paint" });
  // An unpaired origin ignores the shortcuts.
  await f.api.commands.onCommand.emit("toggle-overlay", { id: 7, url: "https://other.example.com/" });
  assert.equal(f.session["facet-overlay-tab:7"], undefined);
});

// A content script after `hello`, with its state as the background sent it.
async function pageOn(f, tab = 3) {
  const page = content(tab);
  await f.connect(page);
  await page.send({ kind: "hello" });
  return page;
}

test("A command after the background lost the page's connection reaches the page again", async () => {
  const f = fixture();
  const p = popup();
  await f.connect(p);
  await p.send({ kind: "pair", tab: 3, pairing: { provider: "github", repo: "org/app" } });
  const page = await pageOn(f);
  // The worker stops: the port closes and its memory of the page is gone.
  await page.onDisconnect.emit();
  const before = f.injected.length;
  await f.api.commands.onCommand.emit("toggle-overlay", { id: 3, url: "https://app.example.com/page" });
  assert.equal(f.injected.length, before + 1, "injecting again makes the running script connect");
  const again = content();
  await f.connect(again);
  await again.send({ kind: "hello" });
  assert.equal(again.sent[0].kind, "state");
  assert.equal(again.sent[0].on, true);
  assert.deepEqual(again.sent[1], { kind: "command", name: "toggle-pin" });
});

test("A restarted background keeps the page's generation and the paint mode the page turned on", async () => {
  const f = fixture();
  const p = popup();
  await f.connect(p);
  await p.send({ kind: "pair", tab: 3, pairing: { provider: "github", repo: "org/app" } });
  const page = await pageOn(f);
  const generation = page.sent[0].epoch;
  // The worker stops; the page's Alt+Shift+P is what connects it again.
  const g = fixture({ storage: { local: f.local, session: f.session } });
  const again = content();
  await g.connect(again);
  await again.send({ kind: "hello", paint: true });
  await again.send({ kind: "paint", paint: true });
  assert.deepEqual(again.sent[0], { kind: "state", on: true, paint: true, epoch: generation }, "the page keeps its index and paints");
  assert.equal(g.badges.get(3).text, "P");
  // The page keeps its index and sends no load; the panel and the layer still
  // get the corpus, which only the old worker's memory held.
  assert.ok(!again.sent.some((m) => m.kind === "index" && m.epoch !== generation));
  const info = { feature: { id: "demo/look/switch" }, value: "demo/look/switch#switch" };
  await again.send({ kind: "panel-open", token: "t1", payload: { info } });
  const panel = port("facet-overlay-panel", { tab: { id: 3 }, url: "chrome-extension://x/panel.html#t1" });
  await g.connect(panel);
  await panel.send({ kind: "panel-hello", token: "t1" });
  // The record shows at once; its facts follow once the corpus is read again.
  assert.deepEqual(panel.sent[0].payload.facts, []);
  assert.deepEqual(panel.sent.at(-1).payload.facts, [
    { kind: "lifecycle", value: "active" },
    { kind: "scenarios", count: 1 },
  ]);
  await panel.send({ kind: "open-atlas", token: "t1", section: "promises" });
  assert.equal(g.readers.open.length, 1, "the record opens in the reader layer");
  assert.equal(g.readers.open[0].route, "/record/demo/look/switch/-/promises");
  // A new pairing after the restart is still a new generation.
  const q = popup();
  await g.connect(q);
  await q.send({ kind: "pair", tab: 3, pairing: { provider: "github", repo: "org/b" } });
  assert.ok(again.sent.at(-1).epoch > generation);
  // A page that connects for the first time takes the stored paint mode.
  const fresh = content();
  await g.connect(fresh);
  await fresh.send({ kind: "hello" });
  assert.equal(fresh.sent[0].kind, "state");
});

test("A new pairing starts a new generation, and a load of the old one is dropped", async () => {
  let release;
  const gate = new Promise((r) => (release = r));
  const f = fixture({
    async snapshot() {
      await gate;
      return { commit: COMMIT, registry: "", files: [] };
    },
  });
  const p = popup();
  await f.connect(p);
  await p.send({ kind: "pair", tab: 3, pairing: { provider: "github", repo: "org/a" } });
  const page = await pageOn(f);
  const first = page.sent.at(-1).epoch;
  const loading = page.send({ kind: "load" });
  await p.send({ kind: "pair", tab: 3, pairing: { provider: "github", repo: "org/b" } });
  const reset = page.sent.at(-1);
  assert.equal(reset.kind, "state");
  assert.ok(reset.epoch > first, "the page learns that its index is from another pairing");
  release();
  await loading;
  assert.ok(!page.sent.some((m) => m.kind === "index"), "results of org/a never reach a page paired with org/b");
  assert.equal((await f.overlay.popupState(3, "https://app.example.com/page")).status.phase, "idle");

  // Off and on again reads the repository anew instead of reusing the index.
  await page.send({ kind: "load" });
  const reads = f.reads.length;
  await p.send({ kind: "toggle", tab: 3, on: false });
  await p.send({ kind: "toggle", tab: 3, on: true });
  await page.send({ kind: "load" });
  assert.equal(f.reads.length, reads + 1);
});

test("The toolbar shows ON, P or OFF on a paired page and greys the mark when off", async () => {
  const f = fixture();
  const p = popup();
  await f.connect(p);
  await p.send({ kind: "pair", tab: 3, pairing: { provider: "github", repo: "org/app" } });
  assert.equal(f.badges.get(3).text, "ON");
  const on = f.badges.get(3).icon;
  await p.send({ kind: "paint", tab: 3, paint: true });
  const page = await pageOn(f);
  await page.send({ kind: "paint", paint: true });
  assert.equal(f.badges.get(3).text, "P");
  await p.send({ kind: "toggle", tab: 3, on: false });
  assert.equal(f.badges.get(3).text, "OFF");
  assert.notDeepEqual(f.badges.get(3).icon.data, on.data, "the mark is greyed");
  await p.send({ kind: "unpair", tab: 3 });
  assert.equal(f.badges.get(3).text, "");
});

test("A tab that is on but cannot get its script back is reported off", async () => {
  const f = fixture({ injectable: false });
  await f.api.storage.session.set({
    "facet-overlay-tab:3": { on: true, paint: false, origin: "https://app.example.com" },
  });
  await f.api.storage.local.set({
    "facet-overlay-pairings": { "https://app.example.com": { provider: "github", repo: "org/app" } },
  });
  const state = await f.overlay.popupState(3, "https://app.example.com/page");
  assert.equal(state.on, false);
});

test("A navigation closes panels and ends an overlay that is not always on", async () => {
  const f = fixture();
  const p = popup();
  await f.connect(p);
  await p.send({ kind: "pair", tab: 3, pairing: { provider: "github", repo: "org/app" } });
  const page = await pageOn(f);
  await page.send({ kind: "panel-open", token: "t1", payload: { info: { feature: { id: "demo/look/switch" } } } });
  await f.api.tabs.onUpdated.emit(3, { status: "loading" }, { id: 3, url: "https://app.example.com/next" });
  assert.equal(f.session["facet-overlay-tab:3"].on, false);
  assert.equal(f.badges.get(3).text, "OFF");
  const panel = port("facet-overlay-panel", { tab: { id: 3 }, url: "chrome-extension://x/panel.html#t1" });
  await f.connect(panel);
  await panel.send({ kind: "panel-hello", token: "t1" });
  assert.equal(panel.sent.length, 0, "the panel of the old page is gone");

  // Always on stays on across the navigation.
  await p.send({ kind: "pair", tab: 3, pairing: { provider: "github", repo: "org/app", always: true } });
  await f.api.tabs.onUpdated.emit(3, { status: "loading" }, { id: 3, url: "https://app.example.com/next" });
  assert.equal(f.session["facet-overlay-tab:3"].on, true);
});

test("Disconnecting an account turns off only the tabs that show records read with it", async () => {
  const f = fixture({ privateRead: (target) => target.repo !== "org/public" });
  const p = popup();
  await f.connect(p);
  await p.send({ kind: "pair", tab: 3, pairing: { provider: "github", repo: "org/app" } });
  await p.send({
    kind: "pair",
    tab: 5,
    pairing: { provider: "gitlab", repo: "g/app", instance: "https://git.example.com" },
  });
  const github = await pageOn(f, 3);
  await github.send({ kind: "load" });
  const gitlab = port("facet-overlay", { tab: { id: 5 }, frameId: 0, url: "https://shop.example.com/page" });
  await f.connect(gitlab);
  await gitlab.send({ kind: "hello" });
  await gitlab.send({ kind: "load" });
  assert.equal(github.sent.at(-1).kind, "index");
  assert.equal(gitlab.sent.at(-1).kind, "index");

  // A GitLab instance's disconnect reaches only the tab read from it.
  await f.overlay.clearPrivate("gitlab", "https://gitlab.com");
  assert.equal(gitlab.sent.at(-1).kind, "index", "another GitLab instance stays");
  await f.overlay.clearPrivate("gitlab", "https://git.example.com");
  assert.deepEqual(gitlab.sent.at(-1), { kind: "state", on: false, paint: false, epoch: 2 });
  assert.equal(github.sent.at(-1).kind, "index", "the GitHub tab stays");
  assert.equal(f.session["facet-overlay-tab:5"].on, false);
  assert.equal((await f.overlay.popupState(5, "https://shop.example.com/page")).on, false);

  // Nothing reads again behind the page's back: it stays off until turned on.
  const reads = f.reads.length;
  await gitlab.send({ kind: "load" });
  assert.equal(f.reads.length, reads);

  await f.overlay.clearPrivate("github");
  assert.equal(github.sent.at(-1).kind, "state");
  assert.equal(github.sent.at(-1).on, false);

  // A public repository read without an account stays when it disconnects.
  await p.send({ kind: "pair", tab: 3, pairing: { provider: "github", repo: "org/public" } });
  await github.send({ kind: "load" });
  const sent = github.sent.length;
  await f.overlay.clearPrivate("github");
  assert.equal(github.sent.length, sent);
});

test("A disconnect after the background restarted still turns the private tab off", async () => {
  const f = fixture({ privateRead: () => true });
  const p = popup();
  await f.connect(p);
  await p.send({ kind: "pair", tab: 3, pairing: { provider: "github", repo: "org/app" } });
  const page = await pageOn(f);
  await page.send({ kind: "load" });
  const generation = page.sent.at(-1).epoch;
  // The worker stopped; the new one has no port and no memory of the read.
  const g = fixture({ storage: { local: f.local, session: f.session } });
  await g.overlay.clearPrivate("github");
  assert.equal(g.session["facet-overlay-tab:3"].on, false);
  assert.ok(g.session["facet-overlay-tab:3"].epoch > generation);
  assert.equal(g.injected.length, 1, "the running page connects again and learns it");
  const again = content();
  await g.connect(again);
  await again.send({ kind: "hello", paint: false });
  assert.equal(again.sent[0].on, false);
  assert.ok(again.sent[0].epoch > generation);
});

test("A private read that a disconnect overtook never reaches the page", async () => {
  let release;
  const gate = new Promise((r) => (release = r));
  const f = fixture({
    privateRead: () => true,
    async snapshot() {
      await gate;
      return { commit: COMMIT, registry: "", files: [] };
    },
  });
  const p = popup();
  await f.connect(p);
  await p.send({ kind: "pair", tab: 3, pairing: { provider: "github", repo: "org/app" } });
  const page = await pageOn(f);
  const loading = page.send({ kind: "load" });
  // The account disconnects while the repository is being read.
  for (let turn = 0; !f.reads.length; turn++) {
    assert.ok(turn < 1000, "the read starts");
    await new Promise((r) => setTimeout(r, 0));
  }
  await f.overlay.clearPrivate("github");
  release();
  await loading;
  assert.ok(!page.sent.some((m) => m.kind === "index"));
});

// The page of a local facet ui answers the background's request for its data.
async function localPage(f, tab = 6) {
  const page = port("facet-overlay", { tab: { id: tab }, frameId: 0, url: "http://localhost:7777/" });
  await f.connect(page);
  await page.send({ kind: "hello" });
  return page;
}
const localData = (instance) => ({
  kind: "local",
  repo: { name: "app", branch: "main", commit: COMMIT, ...(instance === undefined ? {} : { instance }) },
  corpus: { records: { "docs/facets/features/demo/look/switch.yaml": record } },
});
async function localLoad(page, instance) {
  const load = page.send({ kind: "load" });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(page.sent.at(-1).kind, "need-local");
  await page.send(localData(instance));
  await load;
}

const SERVICE_A = "a".repeat(32);
const SERVICE_B = "b".repeat(32);

test("A local pairing binds to the facet ui that answered and refuses another one", async () => {
  const f = fixture();
  const p = popup();
  await f.connect(p);
  await p.send({ kind: "pair", tab: 6, pairing: { provider: "local", service: SERVICE_B } });
  const page = await localPage(f);
  await localLoad(page, SERVICE_A);
  assert.equal(page.sent.at(-1).kind, "index");
  assert.equal(
    f.local["facet-overlay-pairings"]["http://localhost:7777"].service,
    SERVICE_A,
    "the first read binds the pairing, whatever the popup sent",
  );

  // The same facet ui after a restart is still trusted.
  await p.send({ kind: "toggle", tab: 6, on: false });
  await p.send({ kind: "toggle", tab: 6, on: true });
  await localLoad(page, SERVICE_A);
  assert.equal(page.sent.at(-1).kind, "index");

  // Another service on the port: its data is not used, the tab turns off and
  // the popup says why.
  for (const [other, says] of [
    [SERVICE_B, /different service answers on this origin/],
    // A facet ui that reports no identifier is named as such.
    [undefined, /reports no identifier\. Update or restart facet ui/],
    ["not-an-id", /reports no identifier/],
  ]) {
    await p.send({ kind: "toggle", tab: 6, on: true });
    const before = page.sent.filter((m) => m.kind === "index").length;
    await localLoad(page, other);
    assert.equal(page.sent.filter((m) => m.kind === "index").length, before, String(other));
    assert.equal(page.sent.at(-1).kind, "state");
    assert.equal(page.sent.at(-1).on, false);
    const state = await f.overlay.popupState(6, "http://localhost:7777/");
    assert.equal(state.on, false);
    assert.equal(state.status.phase, "error");
    assert.match(state.status.message, says);
  }

  // Pairing again binds the service that answers now.
  await p.send({ kind: "pair", tab: 6, pairing: { provider: "local" } });
  await localLoad(page, SERVICE_B);
  assert.equal(page.sent.at(-1).kind, "index");
  assert.equal(f.local["facet-overlay-pairings"]["http://localhost:7777"].service, SERVICE_B);
});

test("A local pairing from before service identifiers must be paired again", async () => {
  const f = fixture();
  await f.api.storage.local.set({
    "facet-overlay-pairings": { "http://localhost:7777": { provider: "local", always: false } },
  });
  const p = popup();
  await f.connect(p);
  await p.send({ kind: "toggle", tab: 6, on: true });
  const page = await localPage(f);
  await localLoad(page, SERVICE_A);
  assert.ok(!page.sent.some((m) => m.kind === "index"), "no silent trust");
  assert.equal(f.local["facet-overlay-pairings"]["http://localhost:7777"].service, undefined);
  assert.equal((await f.overlay.popupState(6, "http://localhost:7777/")).status.phase, "error");
});

test("Another tab of the origin reads the facet ui the pairing was bound to", async () => {
  const f = fixture();
  f.tabs.set(7, { id: 7, url: "http://localhost:7777/other" });
  const p = popup();
  await f.connect(p);
  await p.send({ kind: "pair", tab: 6, pairing: { provider: "local", always: true } });
  const first = await localPage(f, 6);
  const second = await localPage(f, 7);
  assert.equal(second.sent.at(-1).on, true, "always on");
  // Both tabs load before either answers; the first answer binds the pairing.
  const loads = [first.send({ kind: "load" }), second.send({ kind: "load" })];
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(first.sent.at(-1).kind, "need-local");
  assert.equal(second.sent.at(-1).kind, "need-local");
  await first.send(localData(SERVICE_A));
  await second.send(localData(SERVICE_A));
  await Promise.all(loads);
  assert.equal(first.sent.at(-1).kind, "index");
  assert.equal(second.sent.at(-1).kind, "index", "the facet ui the pairing is bound to is accepted");
  // A different one on that tab is still refused.
  await p.send({ kind: "toggle", tab: 7, on: false });
  await p.send({ kind: "toggle", tab: 7, on: true });
  await localLoad(second, SERVICE_B);
  assert.equal(second.sent.at(-1).kind, "state");
  assert.equal(second.sent.at(-1).on, false);
});

/* --- opaque surface tokens --- */

const TOKEN = "fref_3q2-7w8kQYKJc9tUEdXv7A";
const UNMAPPED = "fref_" + "A".repeat(22);
const ELSEWHERE = "fref_" + "Q".repeat(22);
const SURFACE_REFS = JSON.stringify({
  version: 1,
  refs: { [TOKEN]: "web:demo/look/switch#switch", [ELSEWHERE]: "demo/look/switch" },
});

// A page paired with a private registry whose snapshot carries the map; the
// read succeeds while `access.allowed` holds.
const opaqueFixture = (access, privateRead = () => true, storage) =>
  fixture({
    privateRead,
    storage,
    snapshot() {
      if (!access.allowed) throw new Error("No access to this repository");
      return { commit: COMMIT, registry: "web", files: {}, surfaceRefs: SURFACE_REFS };
    },
  });
async function opaquePage({ privateRead = () => true, always = false } = {}) {
  const access = { allowed: true };
  const f = opaqueFixture(access, privateRead);
  const p = popup();
  await f.connect(p);
  await p.send({ kind: "pair", tab: 3, pairing: { provider: "github", repo: "org/app", registry: "web", always } });
  const page = await pageOn(f);
  await page.send({ kind: "load" });
  return { f, p, page, access };
}
const ask = async (page, tokens, epoch = page.sent.findLast((m) => "epoch" in m).epoch) => {
  const before = page.sent.length;
  await page.send({ kind: "targets", tokens, epoch });
  return page.sent.slice(before).filter((m) => m.kind === "targets");
};

test("A page's opaque tokens resolve from the paired private registry's map, one asked token at a time", async () => {
  const { f, page } = await opaquePage();
  const delivered = page.sent.at(-1);
  assert.equal(delivered.kind, "index");
  // Neither the scanner nor the page's index holds the map.
  assert.equal(Object.hasOwn(f.scans[0], "surfaceRefs"), false);
  assert.ok(!JSON.stringify(page.sent).includes(TOKEN));
  assert.ok(!JSON.stringify(page.sent).includes(ELSEWHERE));

  const malformed = [TOKEN.slice(0, -1) + "B", "fref_short", TOKEN + "=", 7];
  const [answer] = await ask(page, [TOKEN, UNMAPPED, ...malformed]);
  assert.deepEqual(answer, {
    kind: "targets",
    tokens: [TOKEN, UNMAPPED],
    targets: { [TOKEN]: "demo/look/switch#switch" },
    epoch: delivered.epoch,
  });
  // Only the tokens the page named: the other mapped token stays unknown to it.
  assert.ok(!JSON.stringify(page.sent).includes(ELSEWHERE));
  const targets = new Map(Object.entries(answer.targets));
  assert.equal(resolveRef(TOKEN, delivered.index, targets).feature.id, "demo/look/switch");
  for (const token of [UNMAPPED, ...malformed.slice(0, 3)])
    assert.equal(resolveRef(token, delivered.index, targets), null, token);

  // A question of an earlier generation or another frame gets no answer.
  assert.deepEqual(await ask(page, [TOKEN], delivered.epoch - 1), []);
});

test("A map read without an account is not used", async () => {
  const { page } = await opaquePage({ privateRead: () => false });
  const [answer] = await ask(page, [TOKEN]);
  assert.deepEqual(answer.targets, {});
});

test("Disconnecting the account drops the map with the private read, and no cached index brings it back", async () => {
  const { f, p, page, access } = await opaquePage({ always: true });
  assert.deepEqual(Object.keys((await ask(page, [TOKEN]))[0].targets), [TOKEN]);
  access.allowed = false;
  await f.overlay.clearPrivate("github");
  assert.equal(page.sent.at(-1).kind, "state");
  assert.equal(page.sent.at(-1).on, false);

  // A tab opened afterwards on the always-on origin loads without asking for
  // a fresh read: it must not be served the index cached before the disconnect.
  const reads = f.reads.length;
  const opened = await pageOn(f, 4);
  assert.equal(opened.sent.at(-1).on, true);
  await opened.send({ kind: "load" });
  assert.equal(f.reads.length, reads + 1);
  assert.ok(!opened.sent.some((m) => m.kind === "index"));
  assert.deepEqual((await ask(opened, [TOKEN]))[0]?.targets ?? {}, {});

  // Turned on again, the tab reads again and, without access, resolves nothing.
  await p.send({ kind: "toggle", tab: 3, on: true });
  assert.deepEqual((await ask(page, [TOKEN]))[0]?.targets ?? {}, {});
  const before = f.reads.length;
  await page.send({ kind: "load" });
  assert.equal(f.reads.length, before + 1, "the index is read again, not taken from the cache");
  assert.notEqual(page.sent.at(-1).kind, "index");
  assert.deepEqual((await ask(page, [TOKEN]))[0]?.targets ?? {}, {});
});

test("A local pairing resolves no opaque token: facet ui serves no map", async () => {
  const f = fixture();
  const p = popup();
  await f.connect(p);
  await p.send({ kind: "pair", tab: 6, pairing: { provider: "local" } });
  const page = await localPage(f);
  await localLoad(page, SERVICE_A);
  assert.equal(page.sent.at(-1).kind, "index");
  const [answer] = await ask(page, [TOKEN]);
  assert.deepEqual(answer.targets, {});
});

test("A local pairing takes the registry facet ui reports reading only where .facetrc declares registries", async () => {
  const indexFor = async (facetrc, served) => {
    const f = fixture();
    const p = popup();
    await f.connect(p);
    await p.send({ kind: "pair", tab: 6, pairing: { provider: "local" } });
    const page = await localPage(f);
    const load = page.send({ kind: "load" });
    await new Promise((r) => setTimeout(r, 0));
    const data = localData(SERVICE_A);
    await page.send({ ...data, repo: { ...data.repo, ...served }, corpus: { ...data.corpus, facetrc } });
    await load;
    const message = page.sent.at(-1);
    assert.equal(message.kind, "index");
    return message.index;
  };
  const accepts = (index, ref) => resolveRef(ref, index) !== null;
  const declared = "registries:\n  web: {records: docs/facets}\n  api: {records: api}\n";

  // facet ui --registry web: the repository state names the registry it serves.
  const web = await indexFor(declared, { registry: "web", name: "web" });
  assert.equal(web.meta.registry, "web");
  assert.equal(accepts(web, "web:demo/look/switch"), true);
  assert.equal(accepts(web, "api:demo/look/switch"), false);
  assert.equal(accepts(web, "demo/look/switch"), true);

  // A name that is no declared registry falls back to Core's primary one, the
  // first in sorted order.
  const other = await indexFor(declared, { registry: "app" });
  assert.equal(other.meta.registry, "api");
  assert.equal(accepts(other, "api:demo/look/switch"), true);
  assert.equal(accepts(other, "web:demo/look/switch"), false);
  // The name alone is ambiguous (it may be the directory's) and is ignored.
  const named = await indexFor(declared, { name: "web" });
  assert.equal(named.meta.registry, "api");
  assert.equal(accepts(named, "web:demo/look/switch"), false);

  // No registries: neither a reported registry or name nor .facetrc's own
  // name is a registry name. Core's name is "".
  const single = await indexFor("name: web\nrecords: docs/facets\n", { registry: "web", name: "web" });
  assert.equal(single.meta.registry, "");
  assert.equal(accepts(single, "web:demo/look/switch"), false);
  assert.equal(accepts(single, "demo/look/switch"), true);
});

test("A local pairing with a combined workspace accepts a prefix that names the record's product and resolves no token", async () => {
  const f = fixture();
  const p = popup();
  await f.connect(p);
  await p.send({ kind: "pair", tab: 6, pairing: { provider: "local" } });
  const page = await localPage(f);
  const load = page.send({ kind: "load" });
  await new Promise((r) => setTimeout(r, 0));
  const data = localData(SERVICE_A);
  await page.send({
    ...data,
    // facet ui without --registry over a workspace reports no registry.
    repo: { ...data.repo, registry: "" },
    corpus: {
      facetrc: "schema_version: '0.1'\n",
      records: { "web/docs/facets/features/demo/look/switch.yaml": record },
      workspace: {
        products: [
          { name: "api", registry: "billing", records: [] },
          { name: "web", registry: "site", records: ["demo/look/switch"] },
        ],
      },
    },
  });
  await load;
  const message = page.sent.at(-1);
  assert.equal(message.kind, "index");
  // The page gets the prefixes and each record's product, never the corpus.
  assert.ok(!JSON.stringify(message).includes("docs/facets"));
  const accepts = (ref) => resolveRef(ref, message.index) !== null;
  assert.equal(accepts("demo/look/switch"), true);
  assert.equal(accepts("web:demo/look/switch"), true);
  assert.equal(accepts("site:demo/look/switch"), true);
  assert.equal(accepts("api:demo/look/switch"), false);
  assert.equal(accepts("billing:demo/look/switch"), false);
  assert.equal(accepts("shop:demo/look/switch"), false);
  // Like any local pairing it resolves no opaque token.
  const [answer] = await ask(page, [TOKEN]);
  assert.deepEqual(answer.targets, {});
});

test("A question sent right after hello to a restarted background is answered from a new read", async () => {
  const { f, page, access } = await opaquePage();
  const generation = page.sent.at(-1).epoch;
  // The worker stopped: the new one has no port, no generation and no map.
  const g = opaqueFixture(access, () => true, { local: f.local, session: f.session });
  const again = content();
  await g.connect(again);
  // The page says hello and asks at once, as it does when it connects again.
  await Promise.all([
    again.send({ kind: "hello", paint: false }),
    again.send({ kind: "targets", tokens: [TOKEN], epoch: generation }),
  ]);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(g.reads.length, 1, "the map is read again for the question");
  const answers = again.sent.filter((m) => m.kind === "targets");
  assert.deepEqual(answers.map((m) => m.targets), [{ [TOKEN]: "demo/look/switch#switch" }]);
  assert.equal(answers[0].epoch, generation);
});

test("In a single-registry repository a target may name no registry, whatever .facetrc calls itself", async () => {
  const f = fixture({
    privateRead: () => true,
    facetrc: "name: web\nrecords: docs/facets\n",
    snapshot: () => ({
      commit: COMMIT,
      registry: "",
      files: {},
      surfaceRefs: JSON.stringify({ version: 1, refs: { [TOKEN]: "web:demo/look/switch#switch" } }),
    }),
  });
  const p = popup();
  await f.connect(p);
  await p.send({ kind: "pair", tab: 3, pairing: { provider: "github", repo: "org/app" } });
  const page = await pageOn(f);
  await page.send({ kind: "load" });
  assert.equal(page.sent.at(-1).kind, "index");
  const [answer] = await ask(page, [TOKEN]);
  assert.deepEqual(answer.targets, {}, "Core takes the registry key, \"\" here, not the name");
});
