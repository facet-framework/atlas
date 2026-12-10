import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { blobCache } from "../repository/blob-cache.mjs";
import { readRepository } from "../repository/repository.mjs";
import { sessionCacheStore } from "../repository/session-cache-store.mjs";

test("1,200 private files survive worker restart and only a changed blob is downloaded", async () => {
  let credentials = {},
    encrypted;
  const session = {
    get: async () => credentials,
    set: async (value) => Object.assign(credentials, value),
  };
  const stores = {
    open: async () => ({
      match: async () => encrypted?.clone(),
      put: async (_, response) => {
        encrypted = response;
      },
      delete: async () => {
        encrypted = undefined;
      },
    }),
  };
  const scope = () =>
    blobCache(sessionCacheStore(session, stores), {
      maxBytes: 96 * 1024 * 1024,
    }).scope("github:org/private", true);
  const files = new Map(),
    tree = [];
  function entry(path) {
    const data = randomBytes(2048).toString("base64");
    files.set(path, data);
    return {
      path,
      type: "blob",
      sha: createHash("sha1")
        .update(`blob ${data.length}\0${data}`)
        .digest("hex"),
    };
  }
  for (let i = 0; i < 1200; i++) tree.push(entry(`docs/facets/${i}.yaml`));
  let reads = 0;
  const fetcher = async (address) => {
    const u = new URL(address);
    if (u.hostname === "raw.githubusercontent.com") {
      reads++;
      return new Response(files.get(u.pathname.split("/").slice(4).join("/")));
    }
    return Response.json(
      u.pathname.includes("/trees/")
        ? { tree }
        : u.pathname.includes("/commits/")
          ? { sha: "a".repeat(40) }
          : { default_branch: "main" },
    );
  };
  const load = () =>
    readRepository(
      { provider: "github", repo: "org/private" },
      fetcher,
      undefined,
      { cache: scope() },
    );
  await load();
  assert.equal(reads, 1200);
  assert.equal((await load()).timing.cacheHits, 1200);
  assert.equal(reads, 1200);
  tree[10] = entry(tree[10].path);
  assert.equal((await load()).timing.cacheHits, 1199);
  assert.equal(reads, 1201);
  credentials = {};
  assert.equal(await scope().has(tree[0].sha), false);
  assert.equal(encrypted, undefined);
});
