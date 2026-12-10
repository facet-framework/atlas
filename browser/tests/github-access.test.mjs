import test from "node:test";
import assert from "node:assert/strict";
import { githubAccess } from "../extension/hosts/github/github-access.mjs";
const target = { provider: "github", repo: "org/private" };
function auth({ connected = false, approved = false, status = 200 } = {}) {
  let reads = 0;
  return {
    status: async () => ({ connected }),
    installationFor: async () => false,
    hasApproval: async () => approved,
    repositoryFetcher: () => async () => {
      reads++;
      return new Response("", { status });
    },
    reads: () => reads,
  };
}
test("Public repositories pass preflight without login or a local grant", async () => {
  const a = auth({ connected: true });
  assert.deepEqual(
    await githubAccess(target, a, async () => new Response("")),
    { allowed: true, mode: "public" },
  );
  assert.equal(a.reads(), 0);
});
test("Inaccessible private repositories show the access gate before any authenticated download", async () => {
  for (const a of [auth(), auth({ connected: true })]) {
    assert.deepEqual(
      await githubAccess(
        target,
        a,
        async () => new Response("", { status: 404 }),
      ),
      { allowed: false, installation: (await a.status()).connected ? "not-visible" : "sign-in" },
    );
    assert.equal(a.reads(), 0);
  }
});
test("App authorization and a session grant must both permit a private repository", async () => {
  const a = auth({ connected: true, approved: true });
  assert.deepEqual(
    await githubAccess(
      target,
      a,
      async () => new Response("", { status: 404 }),
    ),
    { allowed: true, mode: "authenticated" },
  );
  for (const status of [403, 404])
    assert.deepEqual(
      await githubAccess(
        target,
        auth({ connected: true, approved: true, status }),
        async () => new Response("", { status: 404 }),
      ),
      { allowed: false, installation: "not-visible" },
    );
});
test("Rate limits and network errors are not misrepresented as missing app access", async () => {
  await assert.rejects(
    githubAccess(target, auth(), async () => new Response("", { status: 403 })),
    /HTTP 403/,
  );
  await assert.rejects(
    githubAccess(target, auth(), async () => {
      throw new Error("network");
    }),
    /could not be checked/,
  );
});

test("Only a confirmed owner installation marks the install step complete", async () => {
  const a = auth({ connected: true });
  a.installationFor = async (owner) => owner === "org";
  assert.deepEqual(
    await githubAccess(
      target,
      a,
      async () => new Response(null, { status: 404 }),
    ),
    { allowed: false, installation: "installed" },
  );
});
