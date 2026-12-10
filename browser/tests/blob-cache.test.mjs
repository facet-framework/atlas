import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { blobCache, blobMatches } from "../repository/blob-cache.mjs";
const bytes = (text) => new TextEncoder().encode(text);
const hash = (data) =>
  createHash("sha1").update(`blob ${data.length}\0`).update(data).digest("hex");
const storage = () => {
  let state = {};
  return {
    get: async () => structuredClone(state),
    set: async (value) => {
      state = { ...state, ...structuredClone(value) };
    },
    remove: async (key) => {
      delete state[key];
    },
  };
};
test("Blob cache survives background recreation and isolates repository/privacy scopes", async () => {
  const store = storage(),
    data = bytes("private contents"),
    id = hash(data),
    cache = blobCache(store);
  await cache.scope("github:org/private", true).put(id, data);
  await cache.scope("github:org/private", true).flush();
  const restored = blobCache(store);
  assert.deepEqual(
    await restored.scope("github:org/private", true).get(id),
    data,
  );
  assert.equal(await restored.scope("github:org/private").get(id), undefined);
  assert.equal(
    await restored.scope("github:other/repo", true).get(id),
    undefined,
  );
  assert.equal(await blobMatches(id, bytes("wrong contents")), false);
});
test("Logout removes private entries and invalidates outstanding writers", async () => {
  const store = storage(),
    cache = blobCache(store),
    data = bytes("shared text"),
    id = hash(data);
  const privateScope = cache.scope("github:org/repo", true);
  await privateScope.put(id, data);
  await cache.scope("github:org/public").put(id, data);
  await privateScope.flush();
  await cache.clearPrivate();
  await privateScope.put(id, data);
  await privateScope.flush();
  const restored = blobCache(store);
  assert.equal(
    await restored.scope("github:org/repo", true).get(id),
    undefined,
  );
  assert.deepEqual(await restored.scope("github:org/public").get(id), data);
});
test("Cache evicts least recently used data and rejects content-hash mismatches", async () => {
  let clock = 0;
  const cache = blobCache(storage(), { maxEntries: 2, now: () => ++clock });
  const scoped = cache.scope("github:org/repo");
  const a = bytes("a"),
    b = bytes("b"),
    c = bytes("c");
  await scoped.put(hash(a), a);
  await scoped.put(hash(b), b);
  await scoped.get(hash(a));
  await scoped.put(hash(c), c);
  assert.equal(await scoped.has(hash(b)), false);
  assert.ok(await scoped.has(hash(a)));
  await scoped.put(hash(b), a);
  assert.equal(await scoped.has(hash(b)), false);
});
test("An optional cache write cannot fail repository loading when quota is exhausted", async () => {
  const store = storage();
  store.set = async () => {
    throw new Error("Quota exceeded");
  };
  const cache = blobCache(store),
    scoped = cache.scope("github:org/repo"),
    data = bytes("x");
  await scoped.put(hash(data), data);
  await scoped.flush();
  assert.deepEqual(await scoped.get(hash(data)), data);
  await cache.clearAll();
  assert.equal(await cache.scope("github:org/repo").get(hash(data)), undefined);
});

test("Unavailable or malformed optional cache reads fall back to an empty cache", async () => {
  const unavailable = blobCache({
    ...storage(),
    get: async () => {
      throw new Error("Storage unavailable");
    },
  });
  assert.equal(
    await unavailable.scope("github:org/repo").get("a".repeat(40)),
    undefined,
  );
  const store = storage();
  await store.set({
    "facet:blob-cache:v1": {
      entries: [
        null,
        42,
        ["private:bad", { data: "AA==", encoding: "raw", size: 1, used: 0 }],
      ],
    },
  });
  const cache = blobCache(store);
  await cache.clearPrivate();
  assert.deepEqual(await store.get(), {});
});

test("Disconnecting one provider or GitLab instance preserves other private cache scopes", async () => {
  const store = storage(),
    cache = blobCache(store),
    data = bytes("private"),
    id = hash(data);
  await cache.scope("gitlab:https://one.test:org/repo", true).put(id, data);
  await cache.scope("gitlab:https://two.test:org/repo", true).put(id, data);
  await cache.scope("github:https://github.com:org/repo", true).put(id, data);
  await cache.clearPrivate("gitlab:https://one.test:");
  const restored = blobCache(store);
  assert.equal(
    await restored.scope("gitlab:https://one.test:org/repo", true).get(id),
    undefined,
  );
  assert.deepEqual(
    await restored.scope("gitlab:https://two.test:org/repo", true).get(id),
    data,
  );
  assert.deepEqual(
    await restored.scope("github:https://github.com:org/repo", true).get(id),
    data,
  );
});
