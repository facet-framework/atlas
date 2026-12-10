import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { gitlabAuth } from "../extension/hosts/gitlab/gitlab-auth.mjs";
import { gitlabInstances } from "../extension/hosts/gitlab/instances.mjs";
import { gitlabOrigin } from "../extension/hosts/gitlab-origin.mjs";
import { gitlabAccess } from "../extension/hosts/gitlab/gitlab-access.mjs";
import { context } from "../extension/hosts/routes.mjs";
import { readRepository, SURFACE_MAP_LIMIT } from "../repository/repository.mjs";
import { label } from "../extension/labels.mjs";
import { MAX_DOWNLOAD_LIMIT } from "../repository/limits.mjs";
const store = () => {
  const data = {};
  return {
    data,
    get: async (key) =>
      key ? { [key]: structuredClone(data[key]) } : structuredClone(data),
    set: async (value) => Object.assign(data, structuredClone(value)),
    remove: async (key) => {
      delete data[key];
    },
  };
};
function fixture({
  origin = "https://gitlab.internal.test:8443",
  session = store(),
  callbackState,
  scope = "read_api",
  launchError,
  // Answers an authenticated project request instead of the default file.
  serve = () => null,
} = {}) {
  let clock = 10000,
    launch,
    codeRequest,
    disconnected = 0,
    gate;
  const calls = [];
  const identity = {
    getRedirectURL: () => "https://extension-test.chromiumapp.org/",
    launchWebAuthFlow: async ({ url }) => {
      launch = new URL(url);
      if (gate) await gate;
      if (launchError) throw launchError;
      return `https://extension-test.chromiumapp.org/?code=authorization-test&state=${callbackState ?? launch.searchParams.get("state")}`;
    },
  };
  const fetcher = async (url, options) => {
    calls.push({ url, options });
    assert.equal(new URL(url).origin, origin);
    assert.equal(options.redirect, "error");
    assert.equal(options.credentials, "omit");
    if (url.endsWith("/oauth/token")) {
      codeRequest = new URLSearchParams(options.body);
      assert.equal(options.headers.Authorization, undefined);
      return Response.json({
        access_token: "test-gitlab-secret",
        refresh_token: "discard-refresh",
        token_type: "Bearer",
        expires_in: 7200,
        scope,
      });
    }
    assert.equal(options.headers.Authorization, "Bearer test-gitlab-secret");
    if (url.endsWith("/api/v4/user"))
      return Response.json({ username: "reader" });
    if (url.includes("/api/v4/projects?"))
      return Response.json([{ path_with_namespace: "group/sub/private" }]);
    return serve(url, options) ?? new Response("private file");
  };
  const options = {
    origin,
    clientId: "application123",
    identity,
    session,
    fetcher,
    now: () => clock,
    onDisconnect: async () => {
      disconnected++;
    },
  };
  const auth = gitlabAuth(options);
  return {
    auth,
    session,
    calls,
    options,
    launch: () => launch,
    codeRequest: () => codeRequest,
    advance: (ms) => {
      clock += ms;
    },
    block: (promise) => {
      gate = promise;
    },
    disconnected: () => disconnected,
  };
}
test("Self-hosted OAuth uses S256 PKCE, exact callback state and only read_api; no refresh token persists", async () => {
  const f = fixture();
  const connected = await f.auth.connect();
  const request = f.codeRequest();
  assert.equal(f.launch().searchParams.get("code_challenge_method"), "S256");
  assert.equal(
    f.launch().searchParams.get("code_challenge"),
    createHash("sha256")
      .update(request.get("code_verifier"))
      .digest("base64url"),
  );
  assert.equal(request.has("client_secret"), false);
  assert.ok(!JSON.stringify(connected).includes("test-gitlab-secret"));
  assert.ok(!JSON.stringify(f.session.data).includes("discard-refresh"));
  assert.deepEqual((await f.auth.approveAll()).approved, ["group/sub/private"]);
  await f.auth.disconnect();
  assert.deepEqual(f.session.data, {});
});
test("Wrong OAuth state or excess token scopes cannot authenticate", async () => {
  for (const options of [{ callbackState: "wrong" }, { scope: "api" }]) {
    const f = fixture(options);
    await assert.rejects(f.auth.connect(), /redirect is invalid|read_api/);
    assert.equal((await f.auth.status()).connected, false);
    if (options.callbackState) assert.equal(f.calls.length, 0);
  }
});
test("Browser identity errors are replaced; only own errors and rate limits pass through", async () => {
  // A browser identity failure may quote the callback URL with its code.
  const leaking = new Error(
    "Authorization page could not be loaded: https://extension-test.chromiumapp.org/?code=secret-code&state=abc",
  );
  const f = fixture({ launchError: leaking });
  const error = await f.auth.connect().then(
    () => assert.fail("connect resolved"),
    (rejection) => rejection,
  );
  assert.notEqual(error, leaking);
  assert.equal(
    error.message,
    label("ui.browser-extension-hosts-gitlab.gitlab-auth-gitlab-sign-cancelled-not"),
  );
  assert.doesNotMatch(error.message, /secret|code=|state=/);
  assert.equal((await f.auth.status()).connected, false);
  // A rate limit carries only its retry time and reaches the user unchanged.
  const limited = Object.assign(new Error("API limit reached."), {
    retryAt: 123456,
  });
  const g = fixture({ launchError: limited });
  await assert.rejects(g.auth.connect(), (rejection) => rejection === limited);
});
test("Disconnect while OAuth is open invalidates the callback", async () => {
  const f = fixture();
  let release;
  f.block(
    new Promise((r) => {
      release = r;
    }),
  );
  const connecting = f.auth.connect();
  while (!f.launch()) await new Promise((r) => setImmediate(r));
  await f.auth.disconnect();
  release();
  await assert.rejects(connecting, /cancelled/);
  assert.equal(f.calls.length, 0);
});
test("Private GitLab reads are confined to approved project, instance, GET endpoints and no redirects", async () => {
  const f = fixture();
  await f.auth.connect();
  const read = f.auth.repositoryFetcher("group/sub/private");
  await assert.rejects(
    read(
      "https://gitlab.internal.test:8443/api/v4/projects/group%2Fsub%2Fprivate",
    ),
    /Grant the GitLab project/,
  );
  await f.auth.approveAll();
  for (const url of [
    "https://other.test/api/v4/projects/group%2Fsub%2Fprivate",
    "https://gitlab.internal.test/api/v4/projects/group%2Fsub%2Fprivate",
    "https://gitlab.internal.test:8443/api/v4/projects/group%2Fsub%2Fother",
    "https://gitlab.internal.test:8443/api/v4/projects/group%2Fsub%2Fprivate/members",
    "https://gitlab.internal.test:8443/api/v4/projects/group%2Fsub%2Fprivateevil",
  ])
    await assert.rejects(read(url), /refused/);
  const url =
    "https://gitlab.internal.test:8443/api/v4/projects/group%2Fsub%2Fprivate/repository/files/src%2Fa.js/raw?ref=abc";
  await assert.rejects(read(url, { method: "POST" }), /refused/);
  assert.equal(await (await read(url)).text(), "private file");
  await f.auth.revoke("group/sub/private");
  await assert.rejects(read(url), /Grant the GitLab project/);
});
test("GitLab session restore, instance isolation, short retention and expiry preserve authorization boundaries", async () => {
  const f = fixture();
  await f.auth.connect();
  await f.auth.approveAll();
  const restored = gitlabAuth(f.options);
  assert.equal((await restored.status()).connected, true);
  assert.equal(await restored.hasApproval("group/sub/private"), true);
  const other = fixture({ origin: "https://another.test", session: f.session });
  assert.equal((await other.auth.status()).connected, false);
  await restored.limitRetention(15 * 60000);
  f.advance(16 * 60000);
  assert.equal((await restored.status()).connected, false);
});
test("Instance registration requires explicit host permission and removes dynamic scripts", async () => {
  const local = store();
  let allowed = false,
    registered = [],
    removed = 0;
  const api = {
    storage: { local },
    permissions: {
      contains: async () => allowed,
      remove: async () => {
        removed++;
      },
    },
    scripting: {
      getRegisteredContentScripts: async () => registered,
      registerContentScripts: async (value) => {
        registered = value;
      },
      unregisterContentScripts: async () => {
        registered = [];
      },
    },
  };
  const instances = gitlabInstances(api);
  await assert.rejects(
    instances.add("https://private.test", "app12345"),
    /no access to this GitLab instance/,
  );
  allowed = true;
  await instances.add("https://private.test", "app12345");
  assert.deepEqual(registered[0].matches, ["https://private.test/*"]);
  assert.equal(
    (await instances.get("https://private.test")).clientId,
    "app12345",
  );
  await instances.remove("https://private.test");
  assert.equal(registered.length, 0);
  assert.equal(removed, 1);
  for (const origin of [
    "http://private.test",
    "https://user@private.test",
    "https://private.test/path",
    "https://github.com",
  ])
    assert.throws(() => gitlabOrigin(origin));
});
test("Self-hosted deep links require configured origins and retain nested groups, refs and baselines", () => {
  const url =
    "https://lab.test/group/sub/project/-/atlas/records?facet-ref=main&facet-base=v1";
  assert.equal(context(url), null);
  const target = context(url, undefined, ["https://lab.test"]);
  assert.equal(target.repo, "group/sub/project");
  assert.equal(target.origin, "https://lab.test");
  assert.equal(target.route, "/records");
  assert.equal(target.base, "v1");
});
test("Public/private GitLab access gate and snapshots use the selected origin", async () => {
  const target = {
    provider: "gitlab",
    origin: "https://lab.test",
    repo: "group/sub/project",
  };
  assert.deepEqual(
    await gitlabAccess(
      target,
      null,
      async () => new Response("", { status: 404 }),
    ),
    { allowed: false },
  );
  const snapshot = await readRepository(target, async (url) => {
    assert.equal(new URL(url).origin, target.origin);
    if (url.includes("/commits/")) return Response.json({ id: "fixed" });
    if (url.includes("/repository/tree"))
      return Response.json([{ type: "blob", path: "docs/facets/a.yaml" }]);
    if (url.includes("/repository/files/"))
      return new Response("id: demo/reader/test");
    return Response.json({ default_branch: "main" });
  });
  assert.equal(snapshot.files["docs/facets/a.yaml"], "id: demo/reader/test");
});

test("A GitLab project hint cannot authorize another project's page", () => {
  assert.equal(
    context("https://lab.test/group/other#facet-atlas", "group/private", [
      "https://lab.test",
    ]),
    null,
  );
  assert.equal(
    context("https://lab.test/group/privateevil#facet-atlas", "group/private", [
      "https://lab.test",
    ]),
    null,
  );
  assert.equal(
    context("https://lab.test/group/private/-/tree/main", "group/private", [
      "https://lab.test",
    ]).repo,
    "group/private",
  );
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

test("A private GitLab read stops an oversized body at the reader's limit instead of reading it whole", async () => {
  const MIB = 1024 * 1024;
  const map = endless(MIB);
  const files = {
    ".facetrc.yaml": "records: docs/facets",
    "docs/facets/features/test.yaml": 'schema_version: "0.1"\nid: demo/reader/test\nintent:\n  summary: Example',
  };
  const project = "/api/v4/projects/group%2Fsub%2Fprivate";
  const f = fixture({
    serve(url, options) {
      assert.equal(options.cache, "no-store");
      const { pathname, searchParams } = new URL(url);
      if (pathname === project) return Response.json({ default_branch: "main", visibility: "private" });
      if (pathname.startsWith(`${project}/repository/commits/`)) return Response.json({ id: "c".repeat(40) });
      if (pathname === `${project}/repository/tree`)
        return Response.json(
          // The tree names no sizes, so only the read can bound the map.
          [...Object.keys(files), "docs/facets/surface-refs.json"].map((path) => ({
            path,
            type: "blob",
            mode: "100644",
          })),
        );
      const path = decodeURIComponent(pathname.slice(`${project}/repository/files/`.length).replace(/\/raw$/, ""));
      assert.equal(searchParams.get("ref"), "c".repeat(40));
      if (path === "docs/facets/surface-refs.json") return new Response(map.stream);
      return new Response(files[path]);
    },
  });
  await f.auth.connect();
  await f.auth.approveAll();
  const result = await readRepository(
    { provider: "gitlab", repo: "group/sub/private", origin: f.options.origin },
    f.auth.repositoryFetcher("group/sub/private"),
    () => {},
    { surfaceRefs: true },
  );
  assert.ok(Object.hasOwn(result.files, "docs/facets/features/test.yaml"), "the records are read");
  assert.equal(result.surfaceRefs, undefined, "the oversized map is left out");
  // 4 MiB, one chunk past it, and none ahead: not the fetcher's own limit.
  assert.ok(map.pulls <= SURFACE_MAP_LIMIT / MIB + 2, `pulled ${map.pulls} chunks`);
  assert.equal(map.cancelled, true, "the source is cancelled");
});

test("A private GitLab body past the fetcher's own limit fails there, and a disconnect ends a body being read", async () => {
  const MIB = 1024 * 1024;
  let body = endless(4 * MIB);
  const f = fixture({ serve: (url) => (url.includes("/raw") ? new Response(body.stream) : null) });
  await f.auth.connect();
  await f.auth.approveAll();
  const read = f.auth.repositoryFetcher("group/sub/private");
  const url = `${f.options.origin}/api/v4/projects/group%2Fsub%2Fprivate/repository/files/big.bin/raw?ref=abc`;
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
  await assert.rejects(reader.read(), (error) => error.message === label("ui.browser-extension-hosts-gitlab.gitlab-auth-gitlab-connection-ended"));
  assert.equal(body.cancelled, true);
});

test("A private GitLab body ends with the expiry, and a 401 disconnects even when the cancel fails", async () => {
  const body = endless(1024);
  const refusing = () =>
    new ReadableStream({
      cancel() {
        throw new Error("source refused the cancel");
      },
    });
  const f = fixture({
    serve: (url) => (url.includes("/raw") ? new Response(body.stream) : null),
  });
  await f.auth.connect();
  await f.auth.approveAll();
  const read = f.auth.repositoryFetcher("group/sub/private");
  const url = `${f.options.origin}/api/v4/projects/group%2Fsub%2Fprivate/repository/files/a.bin/raw?ref=abc`;
  const reader = (await read(url)).body.getReader();
  assert.equal((await reader.read()).value.length, 1024);
  // Past the expiry; nothing has disconnected yet.
  f.advance(7200 * 1000 + 1);
  await assert.rejects(reader.read(), { message: label("ui.browser-extension-hosts-gitlab.gitlab-auth-gitlab-connection-ended") });
  assert.equal(body.cancelled, true);

  const g = fixture({ serve: (target) => (target.includes("/raw") ? new Response(refusing(), { status: 401 }) : null) });
  await g.auth.connect();
  await g.auth.approveAll();
  await assert.rejects(g.auth.repositoryFetcher("group/sub/private")(url), {
    message: label("ui.browser-extension-hosts-gitlab.gitlab-auth-gitlab-sign-expired"),
  });
  assert.equal(g.disconnected(), 1, "the 401 disconnects");
});
