import test from "node:test";
import assert from "node:assert/strict";
import {
  installRelay,
  RESULT_LIMIT_BYTES,
  SESSION_HEADROOM_BYTES,
} from "../extension/relay.mjs";
const bytes = (value) =>
  new TextEncoder().encode(JSON.stringify(value)).byteLength;
const event = () => ({
  listeners: [],
  addListener(fn) {
    this.listeners.push(fn);
  },
  emit(...args) {
    for (const fn of this.listeners) fn(...args);
  },
});
function fixture(options = {}) {
  const data = {};
  const extensionOrigin = options.extensionOrigin || "https://extension.test";
  const sent = [];
  const tabs = new Map([
    [7, { id: 7, url: "https://github.com/org/repo#facet-atlas" }],
    [8, { id: 8, url: "https://github.com/org/repo#facet-atlas" }],
  ]);
  let nextTab = 9;
  const api = {
    runtime: {
      id: options.runtimeId || "test-extension",
      onMessage: event(),
      onConnect: event(),
      getURL: (p) => extensionOrigin + "/" + p,
    },
    storage: {
      session: {
        QUOTA_BYTES: 10 * 1024 * 1024,
        async getBytesInUse() {
          return bytes(data);
        },
        async get(key) {
          return structuredClone(key === null ? data : { [key]: data[key] });
        },
        async set(values) {
          Object.assign(data, structuredClone(values));
        },
        async remove(key) {
          delete data[key];
        },
      },
    },
    tabs: {
      onRemoved: event(),
      async create(properties) {
        const tab = { id: nextTab++, ...properties };
        tabs.set(tab.id, tab);
        return { ...tab };
      },
      async get(id) {
        if (!tabs.has(id)) throw new Error("Tab closed");
        return { ...tabs.get(id) };
      },
      async update(id, properties) {
        Object.assign(tabs.get(id), properties);
        return { ...tabs.get(id) };
      },
      async remove(id) {
        tabs.delete(id);
      },
      async sendMessage(tab, message) {
        sent.push({ tab, message });
      },
    },
  };
  const { handle, clearPrivate, openReader, closeReader } = installRelay(api, options);
  // A new service worker: same browser state, empty worker memory.
  const restart = () => {
    api.runtime.onMessage = event();
    api.runtime.onConnect = event();
    api.tabs.onRemoved = event();
    return installRelay(api, options);
  };
  const sender = {
    url: "https://github.com/org/repo#facet-atlas",
    tab: { id: 7 },
  };
  const start = () =>
    handle(
      {
        kind: "facet-start",
        target: { provider: "github", repo: "org/repo", route: "/records" },
      },
      sender,
    );
  const result = (session) =>
    handle(
      {
        kind: "facet-runtime-result",
        session,
        corpus: { records: { a: "yaml" } },
      },
      { url: `http://127.0.0.1:4173/?session=${session}`, tab: { id: 9 } },
    );
  function reader(session, tab = 7, origin = extensionOrigin) {
    const messages = [];
    const port = {
      name: "atlas-reader",
      sender: {
        url: `${origin}/reader.html?session=${session}`,
        tab: { id: tab },
      },
      onMessage: event(),
      onDisconnect: event(),
      postMessage: (m) => messages.push(m),
      disconnect() {
        this.onDisconnect.emit();
      },
    };
    api.runtime.onConnect.emit(port);
    port.onMessage.emit({ kind: "attach", session });
    return { port, messages };
  }
  return {
    api,
    data,
    handle,
    clearPrivate,
    openReader,
    closeReader,
    sender,
    start,
    result,
    reader,
    restart,
    sent,
  };
}
const settle = () => new Promise((resolve) => setImmediate(resolve));
test("Reader receives cached corpus when runtime finishes before iframe attachment", async () => {
  const f = fixture();
  const { session } = await f.start();
  await f.result(session);
  const r = f.reader(session);
  await settle();
  assert.deepEqual(
    r.messages.map((m) => m.kind),
    ["facet-route", "facet-runtime-result"],
  );
  assert.deepEqual(r.messages[1].corpus.records, { a: "yaml" });
});
test("Reader receives live corpus and routes through extension ports without window messages", async () => {
  const f = fixture();
  const { session } = await f.start();
  const r = f.reader(session);
  await settle();
  await f.result(session);
  assert.equal(r.messages.at(-1).kind, "facet-runtime-result");
  await f.handle(
    { kind: "facet-route", session, route: "/record/a/b/c" },
    f.sender,
  );
  assert.equal(r.messages.at(-1).route, "/record/a/b/c");
  r.port.onMessage.emit({ kind: "facet-reader-route", route: "/records" });
  await settle();
  assert.deepEqual(f.sent.at(-1), {
    tab: 7,
    message: { kind: "facet-reader-route", session, route: "/records" },
  });
});
test("A different tab cannot attach to a reader session or submit a runtime result", async () => {
  const f = fixture();
  const { session } = await f.start();
  const r = f.reader(session, 8);
  await settle();
  assert.match(r.messages[0].error, /mismatch/);
  await assert.rejects(
    f.handle(
      { kind: "facet-runtime-result", session },
      { url: `http://127.0.0.1:4173/?session=${session}`, tab: { id: 8 } },
    ),
    /Unknown runtime/,
  );
});
test("Retry reaches initiating tab and stopping removes retained corpus", async () => {
  const f = fixture();
  const { session } = await f.start();
  const r = f.reader(session);
  await settle();
  r.port.onMessage.emit({ kind: "facet-reader-retry" });
  await settle();
  assert.equal(f.sent.at(-1).message.kind, "facet-reader-retry");
  await f.handle({ kind: "facet-stop", session }, f.sender);
  await assert.rejects(f.result(session), /Unknown Atlas/);
});

test("Concurrent route and runtime updates retain both the latest route and corpus", async () => {
  const f = fixture();
  const { session } = await f.start();
  await Promise.all([
    f.result(session),
    f.handle(
      { kind: "facet-route", session, route: "/record/a/b/c" },
      f.sender,
    ),
  ]);
  const r = f.reader(session);
  await settle();
  assert.equal(r.messages[0].route, "/record/a/b/c");
  assert.deepEqual(r.messages[1].corpus.records, { a: "yaml" });
});

test("Mobile mode survives late attachment and exit requests reach the source tab", async () => {
  const f = fixture();
  const { session } = await f.start();
  await f.handle(
    { kind: "facet-mobile-mode", session, locked: true },
    f.sender,
  );
  const r = f.reader(session);
  await settle();
  assert.ok(r.messages.some((m) => m.kind === "facet-mobile-mode" && m.locked));
  r.port.onMessage.emit({ kind: "facet-reader-exit" });
  await settle();
  assert.equal(f.sent.at(-1).message.kind, "facet-reader-exit");
});

test("Leaving a repository for organization settings releases only the originating tab session", async () => {
  const f = fixture();
  const { session } = await f.start();
  await assert.rejects(
    f.handle(
      { kind: "facet-stop", session },
      { url: "https://github.com/organizations/org/settings", tab: { id: 8 } },
    ),
    /tab mismatch/,
  );
  await f.handle(
    { kind: "facet-stop", session },
    { url: "https://github.com/organizations/org/settings", tab: { id: 7 } },
  );
  await assert.rejects(f.result(session), /Unknown Atlas session/);
});

test("Account controls reject GitHub pages, runtime pages, embedded readers and other extensions", async () => {
  let calls = 0;
  const f = fixture({
    account: async () => {
      calls++;
      return { connected: false };
    },
  });
  const trusted = {
    id: "test-extension",
    frameId: 0,
    url: "https://extension.test/account.html",
  };
  for (const sender of [
    f.sender,
    { ...trusted, url: "http://127.0.0.1:4173/" },
    { ...trusted, url: "https://extension.test/reader.html" },
    { ...trusted, frameId: 1 },
    { ...trusted, id: "other" },
  ])
    await assert.rejects(
      f.handle({ kind: "facet-account", action: "begin" }, sender),
      /settings page/,
    );
  assert.equal(calls, 0);
  assert.deepEqual(
    await f.handle({ kind: "facet-account", action: "status" }, trusted),
    { connected: false },
  );
});
test("Private snapshot delivery is runtime-bound and disconnect purges its session and runtime", async () => {
  let loaded = 0;
  const f = fixture({
    loadRepository: async (target, progress, markPrivate) => {
      loaded++;
      await markPrivate();
      assert.equal(target.repo, "org/repo");
      return { files: { source: "private source" } };
    },
  });
  const { session } = await f.start();
  const sender = {
    url: `http://127.0.0.1:4173/?session=${session}`,
    tab: { id: 9 },
    frameId: 0,
  };
  for (const wrong of [
    { ...sender, tab: { id: 77 } },
    { ...sender, url: `http://127.0.0.1:4173/other?session=${session}` },
    { ...sender, frameId: 1 },
  ])
    await assert.rejects(
      f.handle({ kind: "facet-repository-read", session, offset: 0 }, wrong),
      /runtime session/,
    );
  assert.equal(loaded, 0);
  const response = await f.handle(
    {
      kind: "facet-repository-read",
      session,
      offset: 0,
      target: { repo: "org/other" },
    },
    sender,
  );
  assert.equal(JSON.parse(response.chunk).files.source, "private source");
  await f.result(session);
  await f.clearPrivate();
  assert.equal(
    (await f.api.storage.session.get("atlas:" + session))["atlas:" + session],
    undefined,
  );
  assert.ok(f.sent.some((x) => x.message.kind === "facet-session-cleared"));
  await assert.rejects(f.api.tabs.get(9), /closed/);
  await assert.rejects(
    f.handle({ kind: "facet-repository-read", session, offset: 0 }, sender),
    /Unknown Atlas session/,
  );
});

test("Access gate creates neither a runtime tab nor an Atlas session", async () => {
  let probes = 0;
  const f = fixture({
    preflight: async () => {
      probes++;
      return { allowed: false };
    },
  });
  assert.deepEqual(await f.start(), { accessRequired: true });
  assert.equal(probes, 1);
  assert.deepEqual(await f.api.storage.session.get(null), {});
  await assert.rejects(f.api.tabs.get(9), /closed/);
});
test("Preflight validates the repository before checking access and again before starting", async () => {
  let probes = 0,
    finish;
  const f = fixture({
    preflight: () => {
      probes++;
      return new Promise((r) => (finish = r));
    },
  });
  await assert.rejects(
    f.handle(
      {
        kind: "facet-start",
        target: { provider: "github", repo: "org/other" },
      },
      f.sender,
    ),
    /context mismatch/,
  );
  assert.equal(probes, 0);
  const start = f.start();
  await settle();
  await f.api.tabs.update(7, {
    url: "https://github.com/organizations/org/settings",
  });
  finish({ allowed: true });
  await assert.rejects(start, /context mismatch/);
  await assert.rejects(f.api.tabs.get(9), /closed/);
});

test("Native scanner runs inside its source reader without opening a runtime tab", async () => {
  const f = fixture({
    native: true,
    loadRepository: async () => ({
      files: { "docs/facets/demo.yaml": "id: demo/reader/start" },
    }),
  });
  const { session } = await f.start();
  await assert.rejects(f.api.tabs.get(9), /closed/);
  const r = f.reader(session);
  await settle();
  assert.ok(r.messages.some((m) => m.kind === "facet-native-start"));
  const sender = {
    url: `https://extension.test/reader.html?session=${session}`,
    tab: { id: 7 },
    frameId: 1,
  };
  const snapshot = await f.handle(
    { kind: "facet-repository-read", session, offset: 0 },
    sender,
  );
  assert.ok(snapshot.done);
  await assert.rejects(
    f.handle({ kind: "facet-repository-read", session, offset: 0 }, f.sender),
    /native scanner/,
  );
  await assert.rejects(
    f.handle(
      { kind: "facet-runtime-result", session, corpus: {} },
      { ...sender, tab: { id: 8 } },
    ),
    /native scanner/,
  );
  await f.handle(
    {
      kind: "facet-runtime-result",
      session,
      corpus: { records: { a: "yaml" } },
    },
    sender,
  );
  assert.equal(r.messages.at(-1).corpus.records.a, "yaml");
});

test("Extension schemes with null URL origins still require the exact extension host", async () => {
  const f = fixture({
    native: true,
    extensionOrigin: "moz-extension://trusted",
  });
  const { session } = await f.start();
  const sender = {
    url: `moz-extension://attacker/reader.html?session=${session}`,
    tab: { id: 7 },
    frameId: 1,
  };
  assert.equal(
    new URL(sender.url).origin,
    new URL(f.api.runtime.getURL("reader.html")).origin,
  );
  await assert.rejects(
    f.handle({ kind: "facet-runtime-result", session, corpus: {} }, sender),
    /native scanner/,
  );
  const reader = f.reader(session);
  await settle();
  assert.ok(
    reader.messages.some((message) => message.kind === "facet-native-start"),
  );
});

const stored = (f, session) => f.data["atlas:" + session];
test("Session storage keeps a result only until its reader receives it and leaves room for credentials", async () => {
  const f = fixture();
  const quota = f.api.storage.session.QUOTA_BYTES;
  // Credentials and grants share the quota with Atlas sessions.
  f.data.credentials = { token: "x".repeat(64 * 1024) };
  const sessions = [];
  for (const tab of [7, 8]) {
    const { session } = await f.handle(
      {
        kind: "facet-start",
        target: { provider: "github", repo: "org/repo", route: "/" },
      },
      { url: "https://github.com/org/repo#facet-atlas", tab: { id: tab } },
    );
    sessions.push(session);
  }
  // Two near-limit results arrive before either reader attached.
  const large = (session) => ({
    kind: "facet-runtime-result",
    session,
    corpus: { records: { a: "y".repeat(RESULT_LIMIT_BYTES - 4096) } },
  });
  for (const session of sessions)
    await f.handle(large(session), {
      url: `http://127.0.0.1:4173/?session=${session}`,
      tab: { id: stored(f, session).runtime },
    });
  const used = await f.api.storage.session.getBytesInUse(null);
  assert.ok(
    used + SESSION_HEADROOM_BYTES <= quota,
    `${used} bytes leave less than the headroom`,
  );
  assert.equal(
    sessions.filter((session) => stored(f, session).result).length,
    1,
  );
  // Both readers still receive their result; afterwards storage holds none.
  for (const [index, session] of sessions.entries()) {
    const r = f.reader(session, [7, 8][index]);
    await settle();
    const delivered = r.messages.find((m) => m.kind === "facet-runtime-result");
    assert.equal(delivered.session, session);
    assert.equal(delivered.corpus.records.a.length, RESULT_LIMIT_BYTES - 4096);
  }
  for (const session of sessions)
    assert.equal(stored(f, session).result, undefined);
  assert.ok((await f.api.storage.session.getBytesInUse(null)) < 128 * 1024);
});
test("A result delivered to an attached reader is never written to session storage", async () => {
  const f = fixture();
  const { session } = await f.start();
  const r = f.reader(session);
  await settle();
  await f.result(session);
  assert.equal(r.messages.at(-1).kind, "facet-runtime-result");
  assert.equal(stored(f, session).result, undefined);
  assert.equal(stored(f, session).delivered, true);
  // A reader that reloads in the same worker receives it again.
  const again = f.reader(session);
  await settle();
  assert.equal(again.messages.at(-1).kind, "facet-runtime-result");
});
test("An undelivered result survives a service worker restart", async () => {
  const f = fixture();
  const { session } = await f.start();
  await f.result(session);
  f.restart();
  const r = f.reader(session);
  await settle();
  assert.deepEqual(r.messages.at(-1).corpus.records, { a: "yaml" });
  assert.equal(stored(f, session).result, undefined);
});
test("Another tab on the same repository cannot route a session it did not start", async () => {
  const f = fixture();
  const { session } = await f.start();
  const r = f.reader(session);
  await settle();
  await assert.rejects(
    f.handle(
      { kind: "facet-route", session, route: "/record/x" },
      { url: "https://github.com/org/repo#facet-atlas", tab: { id: 8 } },
    ),
    /context mismatch/,
  );
  assert.equal(stored(f, session).route, "/records");
  assert.ok(!r.messages.some((m) => m.route === "/record/x"));
});
test("A native reader can submit a result only for the session in its own URL", async () => {
  const f = fixture({ native: true });
  const { session } = await f.start();
  for (const other of ["other-session", ""])
    await assert.rejects(
      f.handle(
        {
          kind: "facet-runtime-result",
          session,
          corpus: { records: { a: "forged" } },
        },
        {
          url: `https://extension.test/reader.html?session=${other}`,
          tab: { id: 7 },
          frameId: 1,
        },
      ),
      /native scanner/,
    );
  assert.equal(stored(f, session).result, undefined);
});
test("A reader reloaded after a worker restart is told to read again instead of waiting", async () => {
  const f = fixture();
  const { session } = await f.start();
  const first = f.reader(session);
  await settle();
  await f.result(session);
  assert.equal(first.messages.at(-1).kind, "facet-runtime-result");
  f.restart();
  const again = f.reader(session);
  await settle();
  const last = again.messages.at(-1);
  assert.equal(last.kind, "facet-runtime-result");
  assert.match(last.error, /again|Reload/);
});
test("With Chromium dynamic resource URLs the reader and settings page still match by the static extension id", async () => {
  // runtime.getURL names the per-session dynamic id; documents keep the static id.
  const f = fixture({
    native: true,
    extensionOrigin: "chrome-extension://dynamic-session-id",
    runtimeId: "staticextensionid",
    account: async () => ({ connected: false }),
  });
  const { session } = await f.start();
  const r = f.reader(session, 7, "chrome-extension://staticextensionid");
  await settle();
  assert.ok(r.messages.some((m) => m.kind === "facet-native-start"));
  await f.handle(
    { kind: "facet-runtime-result", session, corpus: { records: { a: "yaml" } } },
    {
      url: `chrome-extension://staticextensionid/reader.html?session=${session}`,
      tab: { id: 7 },
      frameId: 4,
    },
  );
  assert.equal(r.messages.at(-1).corpus.records.a, "yaml");
  assert.deepEqual(
    await f.handle(
      { kind: "facet-account", action: "status" },
      {
        id: "staticextensionid",
        frameId: 0,
        url: "chrome-extension://staticextensionid/account.html",
      },
    ),
    { connected: false },
  );
  // Any other extension host is still refused.
  const other = f.reader(session, 7, "chrome-extension://otherextension");
  await settle();
  assert.match(other.messages[0].error, /mismatch/);
  await assert.rejects(
    f.handle(
      { kind: "facet-account", action: "status" },
      {
        id: "staticextensionid",
        frameId: 0,
        url: "chrome-extension://otherextension/account.html",
      },
    ),
    /settings page/,
  );
});

test("The overlay's reader session shows its corpus only in the paired page's tab and ends with the layer", async () => {
  const f = fixture();
  const session = await f.openReader({
    tab: 7,
    corpus: { records: { a: "yaml" } },
    route: "/record/a/b/c",
    target: { provider: "github", repo: "org/repo" },
  });
  const stranger = f.reader(session, 8);
  await settle();
  assert.match(stranger.messages[0].error, /mismatch/);
  const r = f.reader(session);
  await settle();
  assert.deepEqual(r.messages.map((m) => m.kind), ["facet-route", "facet-runtime-result"]);
  assert.equal(r.messages[0].route, "/record/a/b/c");
  assert.deepEqual(r.messages[1].corpus.records, { a: "yaml" });
  assert.equal(f.data["atlas:" + session].result, undefined, "the corpus stays in worker memory");
  // A private corpus goes when private data is cleared.
  assert.equal(f.data["atlas:" + session].privateRead, true);
  await f.closeReader(session);
  assert.equal(f.data["atlas:" + session], undefined);
});
