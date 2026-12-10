import test from "node:test";
import assert from "node:assert/strict";
import { fetchRead, rateLimitError } from "../repository/network.mjs";
import { boundedBytes } from "../repository/bounded-bytes.mjs";
import { readerSettings, validateMaxFiles } from "../extension/settings.mjs";
import { trustedSession } from "../extension/session-storage.mjs";
import { authAlarms } from "../extension/auth-alarms.mjs";
import { instantiateScanner } from "../runtime/wasm-loader.mjs";
import { startNativeScan } from "../extension/reader/native-scan.mjs";
import { repositoryTransfers } from "../repository/repository-transfer.mjs";
import { readRepository } from "../repository/repository.mjs";
const turn = () => new Promise((r) => setImmediate(r));
test("Trusted storage fails closed without a session area and restricts content-script access", async () => {
  await assert.rejects(trustedSession({}), /secure session storage/);
  let level;
  const session = {
    setAccessLevel: async (value) => {
      level = value;
    },
  };
  assert.equal(await trustedSession({ session }), session);
  assert.deepEqual(level, { accessLevel: "TRUSTED_CONTEXTS" });
});
test("GET retries are bounded; permission failures and rate limits are never retried", async () => {
  let calls = 0;
  const waits = [];
  const res = await fetchRead(
    async () => new Response("", { status: ++calls < 3 ? 503 : 200 }),
    "https://example.test",
    {},
    { wait: async (ms) => waits.push(ms) },
  );
  assert.equal(res.status, 200);
  assert.deepEqual(waits, [250, 500]);
  calls = 0;
  const error = rateLimitError(
    new Response("", { status: 429, headers: { "retry-after": "120" } }),
    1000,
  );
  assert.equal(error.retryAt, 121000);
  await assert.rejects(
    fetchRead(async () => {
      calls++;
      return new Response("", {
        status: 403,
        headers: { "x-ratelimit-remaining": "0" },
      });
    }, "https://example.test"),
    /API limit reached/,
  );
  assert.equal(calls, 1);
  calls = 0;
  await fetchRead(async () => {
    calls++;
    return new Response("", { status: 404 });
  }, "https://example.test");
  assert.equal(calls, 1);
});
test("Cancelling a transfer aborts its active loader and stream consumption", async () => {
  let signal;
  const transfers = repositoryTransfers(
    async (_t, _p, _m, s) => {
      signal = s;
      await new Promise((_resolve, reject) =>
        s.addEventListener("abort", () => reject(s.reason), { once: true }),
      );
    },
    async () => ({ target: {}, runtime: 1 }),
    async () => {},
    () => {},
  );
  const read = transfers.read({ session: "s", offset: 0 }, {});
  await turn();
  transfers.clear("s");
  await assert.rejects(read, /cancelled/);
  assert.ok(signal.aborted);
  const controller = new AbortController();
  let cancelled = false;
  const bytes = boundedBytes(
    new ReadableStream({
      cancel() {
        cancelled = true;
      },
    }),
    10,
    controller.signal,
  );
  controller.abort();
  await assert.rejects(bytes);
  assert.ok(cancelled);
});
test("Settings persist file count and retention; malformed values cannot disable limits", async () => {
  let state = {};
  const storage = {
    get: async () => state,
    set: async (v) => {
      state = v;
    },
  };
  const settings = readerSettings(storage);
  assert.equal((await settings.get()).maxFiles, 5000);
  await settings.set({ maxFiles: 20000, retentionMinutes: 15 });
  assert.deepEqual(await readerSettings(storage).get(), {
    maxFiles: 20000,
    retentionMinutes: 15,
  });
  for (const value of [0, Infinity, NaN, 100001, 100.5])
    assert.throws(() => validateMaxFiles(value));
  await assert.rejects(
    settings.set({ maxFiles: 10000, retentionMinutes: 999 }),
  );
});
test("Login alarms resume pending flows and recreate expiry after background restart", async () => {
  let state = { pending: { expiresAt: 100000, interval: 5 } },
    polled = 0;
  const events = [];
  const alarms = authAlarms(
    {
      create: async (name, value) => events.push([name, value]),
      clear: async (name) => events.push([name]),
    },
    {
      status: async () => state,
      poll: async () => {
        polled++;
        state = { connected: true, expiresAt: 900000 };
      },
    },
    () => 1000,
  );
  await alarms.sync();
  assert.ok(
    events.some(
      ([name, value]) => name === "facet-github-login" && value?.when === 31000,
    ),
  );
  await alarms.handle({ name: "facet-github-login" });
  assert.equal(polled, 1);
  assert.ok(
    events.some(
      ([name, value]) =>
        name === "facet-github-expiry" && value?.when === 900000,
    ),
  );
});
test("WASM uses streaming with the right MIME type and buffers only as fallback", async () => {
  const calls = [];
  const wasm = {
    instantiateStreaming: async () => {
      calls.push("stream");
      return {};
    },
    instantiate: async () => {
      calls.push("buffer");
      return {};
    },
  };
  await instantiateScanner(
    new Response("wasm", { headers: { "content-type": "application/wasm" } }),
    {},
    wasm,
  );
  await instantiateScanner(new Response("wasm"), {}, wasm);
  assert.deepEqual(calls, ["stream", "buffer"]);
});
test("A stuck scanner is terminated by its watchdog", async () => {
  let timeout,
    terminated = 0,
    error;
  class Worker {
    terminate() {
      terminated++;
    }
    postMessage() {}
  }
  const input = JSON.stringify({ files: {} });
  const scan = startNativeScan(
    {
      runtime: {
        getURL: (x) => x,
        sendMessage: async () => ({
          chunk: input,
          next: input.length,
          done: true,
        }),
      },
    },
    "s",
    (e) => {
      error = e;
    },
    {
      WorkerClass: Worker,
      timers: {
        setTimeout: (fn) => {
          timeout = fn;
          return 1;
        },
        clearTimeout() {},
      },
    },
  );
  await turn();
  timeout();
  assert.match(error, /timed out/);
  assert.equal(terminated, 1);
  scan.dispose();
});
test("The scanner worker loads from the reader's own origin, not the dynamic resource id", async () => {
  const urls = [];
  class Worker {
    constructor(url) {
      urls.push(url);
    }
    terminate() {}
    postMessage() {}
  }
  const input = JSON.stringify({ files: {} });
  const scan = startNativeScan(
    {
      runtime: {
        getURL: (x) => "chrome-extension://dynamic-session-id/" + x,
        sendMessage: async () => ({
          chunk: input,
          next: input.length,
          done: true,
        }),
      },
    },
    "s",
    () => {},
    {
      WorkerClass: Worker,
      page: "chrome-extension://static-id/reader.html?session=s#/",
      timers: { setTimeout: () => 1, clearTimeout() {} },
    },
  );
  await turn();
  assert.deepEqual(urls, ["chrome-extension://static-id/native-worker.js"]);
  scan.dispose();
});
test("Concurrent duplicate blobs are fetched once and failed snapshots flush completed cache entries", async () => {
  let reads = 0,
    flushes = 0;
  const cache = {
    get: async () => undefined,
    put: async () => {},
    flush: async () => {
      flushes++;
    },
  };
  const fetcher = async (url) => {
    if (url.includes("/commits/")) return Response.json({ sha: "fixed" });
    if (url.includes("/trees/"))
      return Response.json({
        tree: [
          { path: "docs/facets/a.yaml", type: "blob", sha: "same" },
          { path: "docs/facets/b.yaml", type: "blob", sha: "same" },
        ],
      });
    if (url.includes("raw.githubusercontent.com")) {
      reads++;
      await turn();
      return new Response("id: test");
    }
    return Response.json({ default_branch: "main" });
  };
  await readRepository(
    { provider: "github", repo: "org/repo" },
    fetcher,
    () => {},
    { cache },
  );
  assert.equal(reads, 1);
  assert.equal(flushes, 1);
  await assert.rejects(
    readRepository(
      { provider: "github", repo: "org/repo" },
      async (url) =>
        url.includes("raw.githubusercontent.com")
          ? new Response("", { status: 404 })
          : fetcher(url),
      () => {},
      { cache },
    ),
  );
  assert.equal(flushes, 2);
});

test("A repository above 5000 files loads when the configured limit permits it", async () => {
  const tree = [
    { path: "docs/facets/a.yaml", type: "blob", sha: "same", size: 4 },
    ...Array.from({ length: 5000 }, (_, i) => ({
      path: `src/${i}.js`,
      type: "blob",
      sha: "same",
      size: 4,
    })),
  ];
  const fetcher = async (url) => {
    if (url.includes("/trees/")) return Response.json({ tree });
    if (url.includes("/commits/")) return Response.json({ sha: "fixed" });
    if (url.includes("raw.githubusercontent.com"))
      return new Response("id: fixture");
    return Response.json({ default_branch: "main" });
  };
  await assert.rejects(
    readRepository({ provider: "github", repo: "org/repo" }, fetcher),
    /limit: 5000/,
  );
  const result = await readRepository(
    { provider: "github", repo: "org/repo" },
    fetcher,
    () => {},
    { maxFiles: 10000 },
  );
  assert.equal(result.timing.files, 5001);
});
