import test from "node:test";
import assert from "node:assert/strict";
import {
  githubAuth,
  FACET_APP,
} from "../extension/hosts/github/github-auth.mjs";
import { readRepository, SURFACE_MAP_LIMIT } from "../repository/repository.mjs";
import { label } from "../extension/labels.mjs";
import { MAX_DOWNLOAD_LIMIT } from "../repository/limits.mjs";
const SHA = "a".repeat(40);
const TOKEN = "ghu_test_access_token",
  REFRESH = "ghr_test_refresh_token",
  DEVICE = "test-device-secret";
function fixture({
  app = {},
  replies = [],
  expires = 28800,
  session,
  getRetentionMs,
} = {}) {
  let clock = 10000,
    disconnected = 0;
  const calls = [];
  let custom;
  const fetcher = async (url, options = {}) => {
    calls.push({ url, options });
    assert.equal(options.redirect, "error");
    assert.equal(options.credentials, "omit");
    assert.equal(options.cache, "no-store");
    if (custom) {
      const result = await custom(url, options);
      if (result) return result;
    }
    if (url.endsWith("/apps/facet-atlas"))
      return Response.json({
        id: 42,
        slug: FACET_APP.slug,
        owner: { id: FACET_APP.ownerId, login: FACET_APP.owner },
        client_id: "Iv23liTESTCLIENT",
        permissions: { contents: "read", metadata: "read" },
        ...app,
      });
    if (url.endsWith("/login/device/code"))
      return Response.json({
        device_code: DEVICE,
        user_code: "ABCD-1234",
        verification_uri: "https://github.com/login/device",
        expires_in: 900,
        interval: 5,
      });
    if (url.endsWith("/login/oauth/access_token"))
      return Response.json(
        replies.shift() || {
          access_token: TOKEN,
          refresh_token: REFRESH,
          token_type: "bearer",
          expires_in: expires,
        },
      );
    assert.equal(options.headers.Authorization, `Bearer ${TOKEN}`);
    if (url.endsWith("/user")) return Response.json({ login: "test-user" });
    if (url.includes("/user/installations?"))
      return Response.json({
        installations: [
          { id: 1, app_id: 42 },
          { id: 2, app_id: 999 },
        ],
      });
    if (url.includes("/user/installations/1/"))
      return Response.json({ repositories: [{ full_name: "org/private" }] });
    if (url.includes("/user/installations/2/"))
      throw new Error("Wrong app queried");
    return new Response(new Uint8Array([0, 128, 255]));
  };
  const auth = githubAuth({
    fetcher,
    session,
    getRetentionMs,
    now: () => clock,
    onDisconnect: async () => {
      disconnected++;
    },
  });
  async function connect() {
    await auth.begin();
    clock += 5000;
    await auth.poll();
    await auth.repositories();
    await auth.approve("org/private");
  }
  return {
    auth,
    calls,
    connect,
    advance: (ms) => (clock += ms),
    custom: (fn) => (custom = fn),
    disconnected: () => disconnected,
  };
}

test("Official owner and read-only app permissions are required before device authorization", async () => {
  for (const app of [
    { owner: { id: 5, login: FACET_APP.owner } },
    { owner: { id: FACET_APP.ownerId, login: "someone-else" } },
    { permissions: { contents: "write" } },
    { permissions: { contents: "read", issues: "read" } },
    { slug: "other" },
  ]) {
    const f = fixture({ app });
    await assert.rejects(f.auth.begin(), /FACET|permissions/);
    assert.equal(f.calls.length, 1);
  }
});
test("Device polling respects pending and slow_down; UI never receives credentials", async () => {
  const f = fixture({
    replies: [{ error: "authorization_pending" }, { error: "slow_down" }],
  });
  try {
    const initial = await f.auth.begin();
    assert.equal(initial.pending.code, "ABCD-1234");
    await f.auth.poll();
    assert.equal(f.calls.length, 2);
    f.advance(5000);
    await f.auth.poll();
    f.advance(5000);
    assert.equal((await f.auth.poll()).pending.interval, 10);
    const count = f.calls.length;
    f.advance(5000);
    await f.auth.poll();
    assert.equal(f.calls.length, count);
    f.advance(5000);
    const status = await f.auth.poll();
    assert.equal(status.connected, true);
    const publicData = JSON.stringify([initial, status, await f.auth.status()]);
    for (const secret of [TOKEN, REFRESH, DEVICE])
      assert.ok(!publicData.includes(secret));
    assert.ok(!f.calls.some((c) => c.options.body?.includes(REFRESH)));
  } finally {
    await f.auth.disconnect();
  }
});
test("Non-expiring and overly long-lived credentials are refused", async () => {
  for (const expires of [undefined, 0, 28801]) {
    const f = fixture({
      replies: [
        { access_token: TOKEN, token_type: "bearer", expires_in: expires },
      ],
    });
    await f.auth.begin();
    f.advance(5000);
    await assert.rejects(f.auth.poll(), /declined/);
    assert.equal((await f.auth.status()).connected, false);
  }
});
test("A selected repository is required; authenticated file reads only reach the fixed GitHub API", async () => {
  const f = fixture();
  try {
    await f.auth.begin();
    f.advance(5000);
    await f.auth.poll();
    await assert.rejects(f.auth.approve("org/private"), /not granted/);
    assert.deepEqual(await f.auth.repositories(), ["org/private"]);
    await assert.rejects(
      f.auth.repositoryFetcher("org/private")(
        "https://api.github.com/repos/org/private",
      ),
      /Grant the repository/,
    );
    await f.auth.approve("org/private");
    const read = f.auth.repositoryFetcher("org/private");
    for (const url of [
      "https://evil.test/repos/org/private",
      "https://api.github.com/repos/org/other",
      "https://api.github.com/repos/org/private/actions/runs",
      "https://api.github.com/repos/org/privateevil",
      `https://raw.githubusercontent.com/org/other/${SHA}/a`,
      "https://raw.githubusercontent.com/org/private/main/a",
      "https://raw.githubusercontent.com/org/private/facet-evidence/main.json",
      `https://raw.githubusercontent.com/org/private/facet-evidence/x/${SHA}.json`,
      // No branch other than a commit, also not a test-result branch.
      `https://raw.githubusercontent.com/org/private/facet-evidence/${SHA}.json`,
    ])
      await assert.rejects(read(url), /refused/);
    await assert.rejects(
      read("https://api.github.com/repos/org/private", { method: "POST" }),
      /refused/,
    );
    const res = await read(
      `https://raw.githubusercontent.com/org/private/${SHA}/src/a.js`,
    );
    assert.deepEqual(
      [...new Uint8Array(await res.arrayBuffer())],
      [0, 128, 255],
    );
    const last = f.calls.at(-1);
    assert.equal(
      last.url,
      `https://api.github.com/repos/org/private/contents/src/a.js?ref=${SHA}`,
    );
    assert.equal(
      last.options.headers.Accept,
      "application/vnd.github.raw+json",
    );
    assert.ok(
      f.calls
        .filter((c) => c.options.headers?.Authorization)
        .every((c) => c.url.startsWith("https://api.github.com/")),
    );
  } finally {
    await f.auth.disconnect();
  }
});
test("Expiry and 401 clear credentials and private sessions", async () => {
  const f = fixture();
  await f.connect();
  f.advance(28800001);
  assert.equal((await f.auth.status()).connected, false);
  assert.equal(f.disconnected(), 1);
  await assert.rejects(
    f.auth.repositoryFetcher("org/private")(
      "https://api.github.com/repos/org/private",
    ),
    /Connect with GitHub first/,
  );
  const g = fixture();
  await g.connect();
  g.custom(async (url) =>
    url.includes("/repos/") ? new Response("", { status: 401 }) : null,
  );
  await assert.rejects(
    g.auth.repositoryFetcher("org/private")(
      "https://api.github.com/repos/org/private",
    ),
    /sign-in expired/,
  );
  assert.equal((await g.auth.status()).connected, false);
  assert.equal(g.disconnected(), 1);
});
test("Cancelling an in-flight login cannot resurrect credentials", async () => {
  const f = fixture();
  await f.auth.begin();
  f.advance(5000);
  let release, entered;
  const ready = new Promise((r) => (entered = r));
  f.custom((url) =>
    url.endsWith("/access_token")
      ? new Promise((r) => {
          release = r;
          entered();
        })
      : null,
  );
  const poll = f.auth.poll();
  await ready;
  await f.auth.disconnect();
  release(
    Response.json({
      access_token: TOKEN,
      token_type: "bearer",
      expires_in: 28800,
    }),
  );
  await assert.rejects(poll, /cancelled/);
  assert.equal((await f.auth.status()).connected, false);
});
test("A response arriving after disconnect cannot deliver private bytes", async () => {
  const f = fixture();
  await f.connect();
  let release, entered;
  const ready = new Promise((r) => (entered = r));
  f.custom((url) =>
    url.includes("/repos/")
      ? new Promise((r) => {
          release = r;
          entered();
        })
      : null,
  );
  const reading = f.auth.repositoryFetcher("org/private")(
    "https://api.github.com/repos/org/private",
  );
  await ready;
  await f.auth.disconnect();
  release(new Response("private content"));
  await assert.rejects(reading, /ended/);
});

test("Worker restart restores session credentials and grants; disconnect and expiry clear them", async () => {
  let saved = {};
  const session = {
    async get(key) {
      return structuredClone(saved);
    },
    async set(data) {
      saved = structuredClone(data);
    },
    async remove(key) {
      delete saved[key];
    },
  };
  const first = fixture({ session });
  await first.connect();
  assert.ok(!JSON.stringify(saved).includes(REFRESH));
  const restarted = fixture({ session });
  restarted.advance(5000);
  const status = await restarted.auth.status();
  assert.equal(status.connected, true);
  assert.deepEqual(status.approved, ["org/private"]);
  assert.ok(!JSON.stringify(status).includes(TOKEN));
  await restarted.auth.repositoryFetcher("org/private")(
    "https://api.github.com/repos/org/private",
  );
  await restarted.auth.disconnect();
  assert.equal((await fixture({ session }).auth.status()).connected, false);
  await first.auth.disconnect();
  const expiring = fixture({ session, expires: 1 });
  await expiring.connect();
  const late = fixture({ session });
  late.advance(100000);
  assert.equal((await late.auth.status()).connected, false);
  assert.deepEqual(saved, {});
  await expiring.auth.disconnect();
});

test("Concurrent device starts and polls share one request; terminal rejection stays cleared after restart", async () => {
  let saved = {};
  const session = {
    get: async () => structuredClone(saved),
    set: async (v) => {
      saved = structuredClone(v);
    },
    remove: async (k) => {
      delete saved[k];
    },
  };
  const f = fixture({ session, replies: [{ error: "access_denied" }] });
  await Promise.all([f.auth.begin(), f.auth.begin()]);
  assert.equal(
    f.calls.filter((c) => c.url.endsWith("/login/device/code")).length,
    1,
  );
  f.advance(5000);
  const results = await Promise.allSettled([f.auth.poll(), f.auth.poll()]);
  assert.ok(results.every((r) => r.status === "rejected"));
  assert.equal(
    f.calls.filter((c) => c.url.endsWith("/login/oauth/access_token")).length,
    1,
  );
  assert.equal((await fixture({ session }).auth.status()).pending, null);
});
test("All offered repositories can be approved; individual revocation and shorter retention remain enforced", async () => {
  const f = fixture({ getRetentionMs: async () => 60 * 60000 });
  try {
    await f.auth.begin();
    f.advance(5000);
    await f.auth.poll();
    assert.deepEqual((await f.auth.approveAll()).approved, ["org/private"]);
    const original = (await f.auth.status()).expiresAt;
    await f.auth.limitRetention(8 * 3600000);
    assert.equal((await f.auth.status()).expiresAt, original);
    await f.auth.revoke("org/private");
    assert.equal(await f.auth.hasApproval("org/private"), false);
    await assert.rejects(
      f.auth.repositoryFetcher("org/private")(
        "https://api.github.com/repos/org/private",
      ),
      /Grant the repository/,
    );
    f.advance(16 * 60000);
    await f.auth.limitRetention(15 * 60000);
    assert.equal((await f.auth.status()).connected, false);
  } finally {
    await f.auth.disconnect();
  }
});

// A body that never ends, `size` bytes per chunk; it counts the chunks the
// reader pulled from it.
function endless(size) {
  const body = { pulls: 0, cancelled: false };
  body.stream = new ReadableStream(
    {
      pull(controller) {
        body.pulls++;
        controller.enqueue(new Uint8Array(size).fill(32));
      },
      cancel() {
        body.cancelled = true;
      },
    },
    { highWaterMark: 0 },
  );
  return body;
}

test("A private read stops an oversized body at the reader's limit instead of reading it whole", async () => {
  const f = fixture();
  await f.connect();
  const MIB = 1024 * 1024;
  const map = endless(MIB);
  const files = {
    ".facetrc.yaml": "records: docs/facets",
    "docs/facets/features/test.yaml": 'schema_version: "0.1"\nid: demo/reader/test\nintent:\n  summary: Example',
  };
  f.custom((url) => {
    const { pathname, searchParams } = new URL(url);
    if (pathname === "/repos/org/private") return Response.json({ default_branch: "main", private: true });
    if (pathname.startsWith("/repos/org/private/commits/")) return Response.json({ sha: SHA });
    if (pathname.startsWith("/repos/org/private/git/trees/"))
      return Response.json({
        truncated: false,
        // The tree leaves out the map's size, so only the read can bound it.
        tree: [...Object.keys(files), "docs/facets/surface-refs.json"].map((path) => ({
          path,
          type: "blob",
          mode: "100644",
        })),
      });
    const path = decodeURIComponent(pathname.replace("/repos/org/private/contents/", ""));
    assert.equal(searchParams.get("ref"), SHA);
    if (path === "docs/facets/surface-refs.json") return new Response(map.stream);
    return new Response(files[path]);
  });
  try {
    const result = await readRepository(
      { provider: "github", repo: "org/private" },
      f.auth.repositoryFetcher("org/private"),
      () => {},
      { surfaceRefs: true },
    );
    assert.ok(Object.hasOwn(result.files, "docs/facets/features/test.yaml"), "the records are read");
    assert.equal(result.surfaceRefs, undefined, "the oversized map is left out");
    // 4 MiB, one chunk past it, and none ahead: not the fetcher's own limit.
    assert.ok(map.pulls <= SURFACE_MAP_LIMIT / MIB + 2, `pulled ${map.pulls} chunks`);
    assert.equal(map.cancelled, true, "the source is cancelled");
  } finally {
    await f.auth.disconnect();
  }
});

test("A private body past the fetcher's own limit fails there, and a disconnect ends a body being read", async () => {
  const f = fixture();
  await f.connect();
  const MIB = 1024 * 1024;
  let body = endless(4 * MIB);
  f.custom((url) => (url.includes("/contents/") ? new Response(body.stream) : null));
  const read = f.auth.repositoryFetcher("org/private");
  const url = `https://raw.githubusercontent.com/org/private/${SHA}/big.bin`;
  try {
    const whole = await read(url);
    await assert.rejects(whole.arrayBuffer(), /byte limit/);
    // The largest download limit the settings allow, in 4 MiB chunks.
    assert.ok(body.pulls <= MAX_DOWNLOAD_LIMIT / (4 * MIB) + 1, `pulled ${body.pulls} chunks`);
    assert.equal(body.cancelled, true);

    body = endless(MIB);
    const reading = await read(url);
    const reader = reading.body.getReader();
    assert.equal((await reader.read()).value.length, MIB);
    await f.auth.disconnect();
    // The disconnect aborted the read itself.
    await assert.rejects(reader.read(), {
      message: label("ui.browser-extension-hosts-github.github-auth-github-connection-ended-request"),
    });
    assert.equal(body.cancelled, true);
  } finally {
    await f.auth.disconnect();
  }
});

const ENDED = label("ui.browser-extension-hosts-github.github-auth-github-connection-ended");
// A body whose source refuses to be cancelled.
const refusing = () =>
  new ReadableStream({
    cancel() {
      throw new Error("source refused the cancel");
    },
  });

test("A private body ends with the expiry, also before the expiry timer fired", async () => {
  const f = fixture();
  await f.connect();
  const body = endless(1024);
  f.custom((url) => (url.includes("/contents/") ? new Response(body.stream) : null));
  try {
    const reading = await f.auth.repositoryFetcher("org/private")(
      `https://raw.githubusercontent.com/org/private/${SHA}/a.bin`,
    );
    const reader = reading.body.getReader();
    assert.equal((await reader.read()).value.length, 1024);
    // Past the expiry; the timer that would disconnect has not run.
    f.advance(28800 * 1000 + 1);
    await assert.rejects(reader.read(), { message: ENDED });
    assert.equal(body.cancelled, true);
  } finally {
    await f.auth.disconnect();
  }
});

test("A connection that ends between the headers and the hand-off, or a 401, reports only its label when the cancel fails", async () => {
  const f = fixture();
  await f.connect();
  const read = f.auth.repositoryFetcher("org/private");
  const url = `https://raw.githubusercontent.com/org/private/${SHA}/a.bin`;
  try {
    // The expiry passes while the headers arrive.
    f.custom((target) => {
      if (!target.includes("/contents/")) return null;
      f.advance(28800 * 1000 + 1);
      return new Response(refusing());
    });
    await assert.rejects(read(url), { message: ENDED });
  } finally {
    await f.auth.disconnect();
  }

  const g = fixture();
  await g.connect();
  g.custom((target) => (target.includes("/contents/") ? new Response(refusing(), { status: 401 }) : null));
  await assert.rejects(g.auth.repositoryFetcher("org/private")(url), {
    message: label("ui.browser-extension-hosts-github.github-auth-github-sign-expired-connect-again"),
  });
  assert.equal(g.disconnected(), 1, "the 401 disconnects");
  assert.equal((await g.auth.status()).connected, false);
});
