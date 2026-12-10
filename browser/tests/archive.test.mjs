import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { execFileSync } from "node:child_process";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { unpackArchive } from "../repository/archive.mjs";
import { boundedBytes } from "../repository/bounded-bytes.mjs";
import { blobCache } from "../repository/blob-cache.mjs";
import { readRepository } from "../repository/repository.mjs";
const bytes = (text) => new TextEncoder().encode(text);
const hash = (data) =>
  createHash("sha1").update(`blob ${data.length}\0`).update(data).digest("hex");
function archive(files, extra = []) {
  const temp = mkdtempSync(join(tmpdir(), "facet-archive-test-"));
  try {
    mkdirSync(join(temp, "bundle"));
    for (const [path, data] of Object.entries(files)) {
      const file = join(temp, "bundle", path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, data);
    }
    symlinkSync("/outside/repository", join(temp, "bundle", "link"));
    return execFileSync("tar", ["-czf", "-", "-C", temp, ...extra, "bundle"]);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}
test("Bounded archive decoding preserves bytes and excludes symlinks", async () => {
  const data = Uint8Array.from([0, 128, 255]);
  const result = await unpackArchive(
    archive({ "src/data.bin": data, "docs/prototype/test.txt": "hello" }),
  );
  assert.deepEqual(result.get("src/data.bin"), data);
  assert.equal(result.has("link"), false);
  assert.equal(
    new TextDecoder().decode(result.get("docs/prototype/test.txt")),
    "hello",
  );
  await assert.rejects(
    boundedBytes(new Blob([bytes("too large")]).stream(), 3),
    /byte limit/,
  );
  await assert.rejects(
    unpackArchive(archive({ test: "x" }, ["--transform=s|bundle|bundle/..|"])),
    /Invalid repository path/,
  );
});
test("Archive replaces individual public reads; warm cache rechecks commit and uses unchanged blobs", async () => {
  const files = {
    ".facetrc.yaml": bytes("records: docs/facets\n"),
    "docs/facets/features/a.yaml": bytes("id: demo/reader/start\n"),
  };
  for (let i = 0; i < 20; i++)
    files[`src/file-${i}.js`] = bytes(`export const n=${i};\n`);
  let revision = "a".repeat(40),
    state = {},
    alteredArchive = false,
    calls = [];
  const store = {
    get: async () => structuredClone(state),
    set: async (v) => {
      state = { ...state, ...structuredClone(v) };
    },
    remove: async (k) => {
      delete state[k];
    },
  };
  const fetcher = async (url) => {
    calls.push(url);
    if (url.includes("/commits/")) return Response.json({ sha: revision });
    if (url.includes("/trees/"))
      return Response.json({
        tree: Object.entries(files).map(([path, data]) => ({
          path,
          type: "blob",
          mode: "100644",
          sha: hash(data),
          size: data.length,
        })),
      });
    if (url.includes("codeload.github.com"))
      return new Response(archive(alteredArchive ? { ...files, "src/file-0.js": bytes("substituted archive contents") } : files));
    if (url.includes("raw.githubusercontent.com")) {
      const path = decodeURIComponent(url.split(`/${revision}/`)[1]);
      return new Response(files[path], { status: files[path] ? 200 : 404 });
    }
    return Response.json({ default_branch: "main" });
  };
  const target = { provider: "github", repo: "org/repo" };
  const first = await readRepository(target, fetcher, () => {}, {
    archive: true,
    cache: blobCache(store).scope("github:org/repo"),
  });
  assert.equal(first.timing.archiveDownloads, 1);
  assert.equal(
    calls.filter((x) => x.includes("raw.githubusercontent.com")).length,
    1,
  );
  calls = [];
  const warm = await readRepository(target, fetcher, () => {}, {
    archive: true,
    cache: blobCache(store).scope("github:org/repo"),
  });
  assert.deepEqual(warm.files, first.files);
  assert.equal(warm.timing.requests, 3);
  assert.equal(warm.timing.cacheHits, 22);
  alteredArchive = true;
  calls = [];
  const verified = await readRepository(target, fetcher, () => {}, { archive: true });
  assert.deepEqual(verified.files, first.files);
  assert.equal(calls.filter(x => x.includes("raw.githubusercontent.com")).length, 2);
  alteredArchive = false;
  revision = "b".repeat(40);
  files["src/file-0.js"] = bytes("changed file");
  calls = [];
  const changed = await readRepository(target, fetcher, () => {}, {
    archive: true,
    cache: blobCache(store).scope("github:org/repo"),
  });
  assert.equal(changed.files["src/file-0.js"], "changed file");
  assert.equal(changed.timing.cacheHits, 21);
  assert.equal(
    calls.filter((x) => x.includes("raw.githubusercontent.com")).length,
    1,
  );
});
test("Archive failures fall back to commit-pinned file reads", async () => {
  const files = {
    "docs/facets/a.yaml": "id: demo/reader/test",
    ...Object.fromEntries(
      Array.from({ length: 13 }, (_, i) => [`src/${i}.js`, String(i)]),
    ),
  };
  const result = await readRepository(
    { provider: "github", repo: "org/repo" },
    async (url) => {
      if (url.includes("/commits/"))
        return Response.json({ sha: "a".repeat(40) });
      if (url.includes("/trees/"))
        return Response.json({
          tree: Object.entries(files).map(([path, text]) => ({
            path,
            type: "blob",
            mode: "100644",
            size: text.length,
            sha: hash(bytes(text)),
          })),
        });
      if (url.includes("codeload"))
        return new Response("no archive", { status: 503 });
      if (url.includes("raw.githubusercontent.com"))
        return new Response(
          files[url.split("/".concat("a".repeat(40), "/"))[1]],
        );
      return Response.json({ default_branch: "main" });
    },
    () => {},
    { archive: true },
  );
  assert.equal(result.files["docs/facets/a.yaml"], files["docs/facets/a.yaml"]);
  assert.equal(result.timing.archiveDownloads, 0);
});
