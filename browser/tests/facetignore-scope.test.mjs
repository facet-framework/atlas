import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { readRepository } from "../repository/repository.mjs";
import { buildScanner } from "../scripts/build-scanner.mjs";

const MIB = 1024 * 1024;
const bytes = (text) => new TextEncoder().encode(text);
const hash = (data) => createHash("sha1").update(`blob ${data.length}\0`).update(data).digest("hex");
const record = (id) => `schema_version: "0.1"\nid: demo/reader/${id}\nlifecycle: active\nintent:\n  summary: Test\n`;
const anchor = (id) => `// ${"@facet"}: demo/reader/${id}\n// @facet-role: primary\n`;

function tarball(files) {
  const temp = mkdtempSync(join(tmpdir(), "facet-ignore-archive-"));
  try {
    for (const [path, data] of Object.entries(files)) {
      const file = join(temp, "bundle", path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, data);
    }
    return execFileSync("tar", ["-czf", "-", "-C", temp, "bundle"]);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

/**
 * A GitHub- or GitLab-shaped forge serving `files`. `declared` overrides the
 * size GitHub's tree names for a path, so a large ignored file need not exist
 * in memory. It records every URL it serves.
 */
function forge(provider, files, { declared = {} } = {}) {
  const calls = [];
  const commit = "c".repeat(40);
  const encoded = Object.fromEntries(Object.entries(files).map(([p, d]) => [p, typeof d === "string" ? bytes(d) : d]));
  const github = provider === "github";
  const fetcher = async (url) => {
    calls.push(url);
    if (github) {
      if (url.endsWith("/repos/org/repo")) return Response.json({ default_branch: "main" });
      if (url.includes("/commits/")) return Response.json({ sha: commit });
      if (url.includes("/git/trees/"))
        return Response.json({
          tree: Object.entries(encoded).map(([path, data]) => ({
            path,
            type: "blob",
            mode: "100644",
            sha: hash(data),
            size: declared[path] ?? data.length,
          })),
        });
      if (url.includes("codeload.github.com")) return new Response(tarball(encoded));
      const path = decodeURIComponent(url.split(`/${commit}/`)[1]);
      return new Response(encoded[path], { status: encoded[path] ? 200 : 404 });
    }
    const { pathname } = new URL(url);
    const project = "/api/v4/projects/org%2Frepo";
    if (pathname === project) return Response.json({ default_branch: "main", visibility: "public" });
    if (pathname.startsWith(`${project}/repository/commits/`)) return Response.json({ id: commit });
    if (pathname === `${project}/repository/tree`) {
      const page = Number(new URL(url).searchParams.get("page"));
      // GitLab's tree names no sizes.
      const all = Object.entries(encoded).map(([path, data]) => ({ id: hash(data), path, type: "blob", mode: "100644" }));
      return Response.json(all.slice((page - 1) * 100, page * 100));
    }
    if (pathname === `${project}/repository/archive.tar.gz`) return new Response(tarball(encoded));
    const path = decodeURIComponent(pathname.slice(`${project}/repository/files/`.length).replace(/\/raw$/, ""));
    return new Response(encoded[path], { status: encoded[path] ? 200 : 404 });
  };
  const downloaded = () =>
    calls
      .filter((url) => url.includes("raw.githubusercontent.com") || url.includes("/raw?"))
      .map((url) =>
        github
          ? decodeURIComponent(url.split(`/${commit}/`)[1])
          : decodeURIComponent(new URL(url).pathname.split("/repository/files/")[1].replace(/\/raw$/, "")),
      )
      .sort();
  const archives = () => calls.filter((url) => url.includes("codeload") || url.includes("archive.tar.gz")).length;
  return { fetcher, calls, downloaded, archives, target: { provider, repo: "org/repo", ...(github ? {} : { origin: "https://gitlab.example" }) } };
}
const cacheSpy = () => {
  const stored = new Map();
  return {
    stored,
    async get() {},
    async has() {
      return false;
    },
    async put(id, data) {
      stored.set(id, new TextDecoder().decode(data));
    },
    async flush() {},
  };
};

// A repository whose many images are left out by .facetignore, with one
// image re-included by a negated pattern.
function imageRepository(images = 120) {
  const files = {
    ".facetrc.yaml": "records: docs/facets\n",
    ".facetignore": "*.png\n!assets/keep.png\n",
    "docs/facets/features/demo.yaml": record("demo"),
    "src/app.js": anchor("demo"),
    "assets/keep.png": "kept image",
  };
  const declared = {};
  for (let i = 0; i < images; i++) {
    files[`assets/photo-${i}.png`] = `image ${i}`;
    declared[`assets/photo-${i}.png`] = MIB;
  }
  return { files, declared };
}

for (const provider of ["github", "gitlab"])
  test(`${provider}: ignored images count against no limit and are neither downloaded nor cached`, async () => {
    const { files, declared } = imageRepository();
    const repo = forge(provider, files, { declared });
    const cache = cacheSpy();
    // 125 files and, on GitHub, 120 MiB in the tree; 5 files after .facetignore.
    const result = await readRepository(repo.target, repo.fetcher, () => {}, { maxFiles: 100, maxDownloadMiB: 16, cache });
    assert.deepEqual(Object.keys(result.files).sort(), [
      ".facetignore",
      ".facetrc.yaml",
      "assets/keep.png",
      "docs/facets/features/demo.yaml",
      "src/app.js",
    ]);
    assert.deepEqual(repo.downloaded(), Object.keys(result.files).sort());
    assert.ok(![...cache.stored.values()].some((text) => text.startsWith("image ")), "no ignored image is cached");
    assert.equal(cache.stored.size, 5);
  });

for (const provider of ["github", "gitlab"])
  test(`${provider}: the file limit names the files in scope after .facetignore`, async () => {
    const files = { ".facetrc.yaml": "records: docs/facets\n", ".facetignore": "*.png\n", "docs/facets/a.yaml": record("a") };
    for (let i = 0; i < 110; i++) files[`src/${i}.js`] = "x";
    for (let i = 0; i < 200; i++) files[`img/${i}.png`] = "x";
    const repo = forge(provider, files);
    await assert.rejects(readRepository(repo.target, repo.fetcher, () => {}, { maxFiles: 100 }), {
      message: "113 files are in scope after .facetignore; limit: 100. Raise the file limit in the FACET extension settings.",
    });
    assert.deepEqual(repo.downloaded(), [".facetignore", ".facetrc.yaml"], "nothing past the ignore files is downloaded");
  });

test("github: the download limit names the files and bytes in scope after .facetignore", async () => {
  const files = { ".facetrc.yaml": "records: docs/facets\n", ".facetignore": "*.png\n", "docs/facets/a.yaml": record("a"), "data/big.bin": "x", "img/a.png": "x" };
  const repo = forge("github", files, { declared: { "data/big.bin": 20 * MIB, "img/a.png": 500 * MIB } });
  await assert.rejects(readRepository(repo.target, repo.fetcher, () => {}, { maxDownloadMiB: 16 }), {
    message:
      "4 files with 20.0 MiB are in scope after .facetignore, more than the download limit of 16 MiB. Raise “Download limit per snapshot” in the FACET extension settings (at most 256 MiB).",
  });
});

test("gitlab: without sizes in the tree, the download names the files in scope when it passes the limit", async () => {
  const files = { ".facetrc.yaml": "records: docs/facets\n", ".facetignore": "*.png\n", "docs/facets/a.yaml": record("a"), "data/big.bin": new Uint8Array(17 * MIB), "img/a.png": "x" };
  const repo = forge("gitlab", files);
  await assert.rejects(readRepository(repo.target, repo.fetcher, () => {}, { maxDownloadMiB: 16 }), {
    message:
      "4 files are in scope after .facetignore; downloading them exceeds the download limit of 16 MiB. Raise “Download limit per snapshot” in the FACET extension settings (at most 256 MiB).",
  });
});

test("github: the archive is used when ignored content is small and its ignored files stay out of snapshot and cache", async () => {
  const files = { ".facetrc.yaml": "records: docs/facets\n", ".facetignore": "*.png\n", "docs/facets/a.yaml": record("a"), "img/a.png": "small image" };
  for (let i = 0; i < 20; i++) files[`src/${i}.js`] = `export const n = ${i};\n`;
  const repo = forge("github", files);
  const cache = cacheSpy();
  const result = await readRepository(repo.target, repo.fetcher, () => {}, { archive: true, cache });
  assert.equal(repo.archives(), 1);
  assert.equal(result.timing.archiveDownloads, 1);
  assert.equal(result.files["img/a.png"], undefined);
  assert.ok(![...cache.stored.values()].includes("small image"));
  // Only the ignore file the selection reads before the archive is fetched alone.
  assert.deepEqual(repo.downloaded(), [".facetignore", ".facetrc.yaml"]);
});

for (const provider of ["github", "gitlab"])
  test(`${provider}: the archive is skipped when it would mostly carry ignored files`, async () => {
    const { files, declared } = imageRepository(30);
    for (let i = 0; i < 15; i++) files[`src/${i}.js`] = `export const n = ${i};\n`;
    const repo = forge(provider, files, { declared });
    const result = await readRepository(repo.target, repo.fetcher, () => {}, { archive: true });
    assert.equal(repo.archives(), 0);
    assert.equal(result.timing.archiveDownloads, 0);
    assert.equal(Object.keys(result.files).length, 20);
    assert.ok(!repo.downloaded().some((path) => path.startsWith("assets/photo-")));
  });

test("a snapshot read past .facetignore scans exactly as the whole repository does", async () => {
  const files = {
    ".facetrc.yaml": "records: docs/facets\n",
    ".facetignore": "*.png\nfixtures/\n!fixtures/keep.js\n",
    ".gitignore": "*.log\n",
    "docs/facets/features/start.yaml": record("start"),
    "docs/facets/features/other.yaml": record("other"),
    "src/start.js": anchor("start") + "export const v = 1;\n",
    "src/ui/.facetignore": "generated/\n",
    "src/ui/generated/start.js": anchor("start"),
    "src/ui/view.js": anchor("other"),
    "fixtures/keep.js": anchor("other"),
    "fixtures/skip.js": anchor("start"),
    "debug.log": anchor("other"),
  };
  for (let i = 0; i < 30; i++) files[`assets/${i}.png`] = `// ${"@facet"}: demo/reader/start\n`;
  const repo = forge("github", files);
  const snapshot = await readRepository(repo.target, repo.fetcher);
  assert.ok(!Object.keys(snapshot.files).some((path) => path.endsWith(".png") || path === "debug.log"));

  const temp = mkdtempSync(join(tmpdir(), "facet-ignore-e2e-"));
  try {
    const scan = (name, tree) => {
      const root = join(temp, name);
      for (const [path, data] of Object.entries(tree)) {
        mkdirSync(dirname(join(root, path)), { recursive: true });
        writeFileSync(join(root, path), data);
      }
      const input = join(temp, `${name}.json`),
        output = join(temp, `${name}-corpus.json`);
      writeFileSync(input, JSON.stringify({ files: tree, commit: "commit" }));
      execFileSync(join(temp, "scanner"), [root, input, output], { stdio: ["ignore", "ignore", "pipe"] });
      const corpus = JSON.parse(readFileSync(output, "utf8").replaceAll(root, "/repository"));
      delete corpus.scan.scannedAt;
      return corpus;
    };
    buildScanner(join(temp, "scanner"));
    const whole = scan("whole", files);
    const read = scan("snapshot", snapshot.files);
    assert.deepEqual(read, whole);
    assert.deepEqual(
      whole.scan.anchors["demo/reader/start"].map((a) => a.path),
      ["src/start.js"],
    );
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});
