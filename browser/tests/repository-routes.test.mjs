import test from "node:test";
import assert from "node:assert/strict";
import { context, safePath } from "../extension/hosts/routes.mjs";
import { readRepository, SURFACE_MAP_LIMIT } from "../repository/repository.mjs";
import { buildIndex, surfaceTargets } from "../overlay/index.mjs";
import { resolveRef } from "../overlay/model.mjs";

test("GitHub hash and path routes, explicit refs and registry", () => {
  assert.equal(
    context("https://github.com/org/repo#facet-atlas/record/a/b/c").route,
    "/record/a/b/c",
  );
  assert.equal(
    context("https://github.com/org/repo/atlas/records").route,
    "/records",
  );
  const c = context(
    "https://github.com/org/repo?facet-ref=feature%2Fx&facet-registry=app#facet-atlas",
  );
  assert.equal(c.ref, "feature/x");
  assert.equal(c.registry, "app");
  assert.equal(c.route, "/");
  assert.equal(context("https://example.com/a/b"), null);
});
test("GitLab nested groups and reserved /-/ route", () => {
  assert.deepEqual(context("https://gitlab.com/a/b/project/-/atlas/records"), {
    provider: "gitlab",
    repo: "a/b/project",
    route: "/records",
    ref: "",
    registry: "",
  });
  assert.equal(
    context("https://gitlab.com/a/b/project#facet-atlas", "a/b/project").route,
    "/",
  );
  assert.equal(context("https://gitlab.com/a/b/project"), null);
});
test("Repository paths reject traversal and prototype pollution", () => {
  for (const p of [
    "../x",
    "/etc/passwd",
    "a/../b",
    "a\\b",
    "bad\0path",
    "a//b",
  ])
    assert.throws(() => safePath(p));
});
function github({ truncated = false, rc = "records: docs/facets", privateRepo = false, extraFiles = {}, withSha = false } = {}) {
  const calls = [];
  const options = [];
  const files = {
    ".facetrc.yaml": rc,
    "docs/facets/features/test.yaml":
      'schema_version: "0.1"\nid: demo/reader/test\nintent:\n  summary: Example',
    "docs/facets/taxonomy.yaml": "domains: []",
    ...extraFiles,
  };
  return {
    calls,
    options,
    fetcher: async (url, init) => {
      calls.push(url);
      options.push({ url, cache: init.cache });
      assert.equal(init.credentials, "omit");
      if (url.endsWith("/repos/org/repo"))
        return Response.json({ default_branch: "main", private: privateRepo });
      if (url.includes("/commits/")) return Response.json({ sha: "fixed-sha" });
      if (url.includes("/git/trees/"))
        return Response.json({
          truncated,
          tree: Object.keys(files).map((path) => ({
            path,
            type: "blob",
            mode: "100644",
            ...(withSha ? { sha: "sha:" + path } : {}),
          })),
        });
      const path = decodeURIComponent(url.split("/fixed-sha/")[1] || "");
      if (typeof files[path] === "function") return files[path]();
      return new Response(files[path], { status: files[path] ? 200 : 404 });
    },
  };
}
test("Only the overlay's read of a private repository returns the selected registry's opaque-token map, beside the files", async () => {
  const path = "docs/facets/surface-refs.json";
  const sibling = "other/surface-refs.json";
  const map = '{"version":1,"refs":{}}';
  const target = { provider: "github", repo: "org/repo", registry: "web", base: "old" };
  for (const [privateRepo, surfaceRefs] of [[false, true], [true, false], [true, true]]) {
    const mock = github({
      privateRepo,
      rc: "registries:\n  web: {records: docs/facets}\n  other: {records: other}",
      extraFiles: { [path]: map, [sibling]: "another registry's map", "other/a.yaml": "id: x/y" },
      withSha: true,
    });
    const cached = [];
    const cache = {
      async get() {},
      async has() {
        return false;
      },
      async put(id, data) {
        cached.push(new TextDecoder().decode(data));
      },
      async flush() {},
    };
    const result = await readRepository(target, mock.fetcher, () => {}, { surfaceRefs, cache });
    const included = privateRepo && surfaceRefs;
    assert.equal(result.surfaceRefs, included ? map : undefined);
    const mapReads = mock.options.filter((o) => o.url.endsWith(path));
    assert.equal(mapReads.length, included ? 1 : 0);
    assert.ok(mapReads.every((o) => o.cache === "no-store"), "the map never enters the HTTP cache");
    assert.equal(mock.calls.some((url) => url.endsWith(sibling)), false);
    assert.ok(cached.length > 0, "the other files pass through the blob cache");
    assert.ok(!cached.some((data) => data.includes('"refs"') || data.includes("another registry")));
    for (const data of [result, result.before]) {
      for (const file of [path, sibling]) {
        assert.equal(Object.hasOwn(data.files, file), false);
        assert.equal(Object.hasOwn(data.binaries, file), false);
      }
    }
    assert.equal(result.before.surfaceRefs, undefined);
  }
});
test("A single-registry repository paired with a registry name reads under Core's empty name and rejects that name as a prefix", async () => {
  const path = "docs/facets/surface-refs.json";
  const token = "fref_" + "A".repeat(22);
  const read = async (rc, refs) => {
    const mock = github({
      privateRepo: true,
      rc,
      extraFiles: { [path]: JSON.stringify({ version: 1, refs: { [token]: refs } }) },
    });
    return readRepository({ provider: "github", repo: "org/repo", registry: "web" }, mock.fetcher, () => {}, {
      surfaceRefs: true,
    });
  };
  const resolves = (result, ref) => {
    const records = { "test.yaml": result.files["docs/facets/features/test.yaml"] };
    return resolveRef(ref, buildIndex({ records }, { registry: result.registry }), new Map()) !== null;
  };

  // No registries in .facetrc: the pairing's name and .facetrc's own name count for nothing.
  const single = await read("name: web\nrecords: docs/facets", "web:demo/reader/test");
  assert.equal(single.registry, "");
  assert.equal(surfaceTargets(single.surfaceRefs, single.registry), null, "a token target naming web is refused");
  assert.equal(resolves(single, "web:demo/reader/test"), false, "a readable reference naming web is refused");
  assert.equal(resolves(single, "demo/reader/test"), true);
  const plain = await read("name: web\nrecords: docs/facets", "demo/reader/test");
  assert.deepEqual(surfaceTargets(plain.surfaceRefs, plain.registry), new Map([[token, "demo/reader/test"]]));

  // Declared registries: the pairing selects one and its name is accepted.
  const declared = await read("registries:\n  web: {records: docs/facets}", "web:demo/reader/test");
  assert.equal(declared.registry, "web");
  assert.deepEqual(surfaceTargets(declared.surfaceRefs, declared.registry), new Map([[token, "demo/reader/test"]]));
  assert.equal(resolves(declared, "web:demo/reader/test"), true);
});
test("Without a chosen registry a forge read takes Core's primary one, and registries naming none are a single registry", async () => {
  const read = (rc, registry) => {
    const mock = github({ rc, extraFiles: { "other/features/a.yaml": 'schema_version: "0.1"\nid: demo/reader/other' } });
    return readRepository({ provider: "github", repo: "org/repo", ...(registry ? { registry } : {}) }, mock.fetcher);
  };
  // Declared web before api: the primary one is api, first in sorted order.
  const primary = await read("registries:\n  web: {records: docs/facets}\n  api: {records: other}");
  assert.equal(primary.registry, "api");
  assert.equal(primary.root, "other");
  const chosen = await read("registries:\n  web: {records: docs/facets}\n  api: {records: other}", "web");
  assert.equal(chosen.registry, "web");
  assert.equal(chosen.root, "docs/facets");
  // An empty registries map names no registry: Core reads the single one.
  for (const registry of ["", "web"]) {
    const single = await read("registries: {}\nrecords: docs/facets", registry);
    assert.equal(single.registry, "");
    assert.equal(single.root, "docs/facets");
  }
});
test("A map that cannot be read leaves the tokens unmapped and the records readable", async () => {
  const path = "docs/facets/surface-refs.json";
  const read = async (map) => {
    const mock = github({ privateRepo: true, extraFiles: { [path]: map } });
    const result = await readRepository({ provider: "github", repo: "org/repo" }, mock.fetcher, () => {}, { surfaceRefs: true });
    assert.ok(Object.hasOwn(result.files, "docs/facets/features/test.yaml"), "the records are read");
    return result.surfaceRefs;
  };
  const valid = '{"version":1,"refs":{}}';
  assert.equal(await read(valid), valid);
  for (const [why, map] of [
    ["a server error", () => new Response("no", { status: 500 })],
    ["a network failure", () => Promise.reject(new TypeError("Failed to fetch"))],
    ["more than its own limit", "x".repeat(SURFACE_MAP_LIMIT + 1)],
    ["bytes that are no UTF-8", new Uint8Array([0x7b, 0xff, 0x7d])],
  ])
    assert.equal(await read(map), undefined, why);
  // A byte order mark is kept, so the parser refuses it as Go does.
  assert.equal(await read(new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode(valid)])), "\uFEFF" + valid);

  // A cancelled read still stops.
  const controller = new AbortController();
  const mock = github({
    privateRepo: true,
    extraFiles: {
      [path]: () => {
        controller.abort(new Error("cancelled"));
        return Promise.reject(new DOMException("aborted", "AbortError"));
      },
    },
  });
  await assert.rejects(
    readRepository({ provider: "github", repo: "org/repo" }, mock.fetcher, () => {}, { surfaceRefs: true, signal: controller.signal }),
  );
});
test("GitHub reads all files from pinned commit", async () => {
  const mock = github();
  const result = await readRepository(
    { provider: "github", repo: "org/repo" },
    mock.fetcher,
  );
  assert.equal(result.commit, "fixed-sha");
  assert.equal(Object.keys(result.files).length, 3);
  assert.ok(
    mock.calls
      .filter((x) => x.includes("raw.githubusercontent"))
      .every((x) => x.includes("/fixed-sha/")),
  );
});
test("Truncation fails and multiple registries default to the first declared registry", async () => {
  await assert.rejects(
    readRepository(
      { provider: "github", repo: "org/repo" },
      github({ truncated: true }).fetcher,
    ),
    /truncated/,
  );
  const mock = github({
    rc: "registries:\n  a:\n    records: docs/facets\n  b:\n    records: other",
  });
  assert.equal(
    (
      await readRepository(
        { provider: "github", repo: "org/repo" },
        mock.fetcher,
      )
    ).registry,
    "a",
  );
  assert.equal(
    (
      await readRepository(
        { provider: "github", repo: "org/repo", registry: "a" },
        mock.fetcher,
      )
    ).root,
    "docs/facets",
  );
});
test("API failures do not produce empty success", async () => {
  await assert.rejects(
    readRepository(
      { provider: "github", repo: "org/repo" },
      async () => new Response("", { status: 403 }),
    ),
    /403/,
  );
});
test("GitLab paginates and reads using resolved commit", async () => {
  const calls = [];
  const fetcher = async (url) => {
    calls.push(url);
    if (url.endsWith("projects/a%2Fb%2Fc"))
      return Response.json({ default_branch: "main" });
    if (url.includes("/commits/")) return Response.json({ id: "commit-id" });
    if (url.includes("/tree?") && url.includes("page=1&"))
      return Response.json(
        Array.from({ length: 100 }, (_, i) => ({
          type: "tree",
          path: `dir${i}`,
        })),
      );
    if (url.includes("/tree?"))
      return Response.json([
        { type: "blob", mode: "100644", path: "docs/facets/test.yaml" },
      ]);
    assert.ok(url.endsWith("ref=commit-id"));
    return new Response('schema_version: "0.1"\nid: demo/reader/test');
  };
  const r = await readRepository(
    { provider: "gitlab", repo: "a/b/c" },
    fetcher,
  );
  assert.equal(r.commit, "commit-id");
  assert.ok(calls.some((x) => x.includes("page=2&")));
});

test("Pinned current and baseline trees include source, ignore files and lossless binary data", async () => {
  const paths = [
    "docs/facets/features/demo.yaml",
    "src/main.js",
    ".facetignore",
    "asset.bin",
  ];
  const commits = [];
  const fetcher = async (url) => {
    if (url.endsWith("/repos/org/repo"))
      return Response.json({ default_branch: "main" });
    if (url.includes("/commits/"))
      return Response.json({ sha: url.endsWith("/v1") ? "old" : "new" });
    if (url.includes("/git/trees/"))
      return Response.json({
        tree: paths.map((path) => ({ path, type: "blob", mode: "100644" })),
      });
    const commit = url.split("/")[5];
    commits.push(commit);
    if (url.endsWith("asset.bin"))
      return new Response(new Uint8Array([0, 128, 255]));
    if (url.endsWith("main.js"))
      return new Response(
        `// ${"@facet"}: demo/reader/start\nconst v = '${commit}';`,
      );
    if (url.endsWith(".facetignore")) return new Response("generated/\n");
    return new Response('schema_version: "0.1"\nid: demo/reader/start');
  };
  const out = await readRepository(
    { provider: "github", repo: "org/repo", base: "v1" },
    fetcher,
  );
  assert.equal(out.baseCommit, "old");
  assert.match(out.files["src/main.js"], /new/);
  assert.match(out.before.files["src/main.js"], /old/);
  assert.equal(out.files[".facetignore"], "generated/\n");
  assert.deepEqual(
    [...Buffer.from(out.binaries["asset.bin"], "base64")],
    [0, 128, 255],
  );
  assert.equal(
    context("https://github.com/org/repo?facet-base=v1#facet-atlas").base,
    "v1",
  );
});

test("Oversized trees cannot appear as a successful scan", async () => {
  for (const entry of [
    { path: "huge.bin", type: "blob", size: 65 * 1024 * 1024 },
  ]) {
    await assert.rejects(
      readRepository({ provider: "github", repo: "org/repo" }, async (url) => {
        if (url.includes("/trees/")) return Response.json({ tree: [entry] });
        if (url.includes("/commits/")) return Response.json({ sha: "new" });
        return Response.json({ default_branch: "main" });
      }),
      /64 MiB/,
    );
  }
});

test("Prototype-like directory names are filesystem paths, not object keys", () => {
  for (const name of ["prototype", "constructor", "__proto__"])
    assert.equal(safePath(`docs/${name}/file.js`), `docs/${name}/file.js`);
});

test("Selected sources exclude unrelated submodules and preserve prototype-named files", async () => {
  const files = {
    ".facetrc.yaml":
      "registries:\n  core:\n    records: docs/facets\n    sources: [src]\n  ui:\n    records: docs/ui\n    sources: [vendor/ui]\n",
    "docs/facets/test.yaml": "id: demo/reader/test",
    "src/prototype/file.js": "export const x = 1;",
  };
  const result = await readRepository(
    { provider: "github", repo: "org/repo" },
    async (url) => {
      if (url.includes("/trees/"))
        return Response.json({
          tree: [
            ...Object.keys(files).map((path) => ({
              path,
              type: "blob",
              mode: "100644",
            })),
            { path: "vendor/ui", type: "commit", mode: "160000" },
            {
              path: "design/huge.bin",
              type: "blob",
              mode: "100644",
              size: 100 * 1024 * 1024,
            },
          ],
        });
      if (url.includes("/commits/")) return Response.json({ sha: "fixed" });
      if (url.includes("raw.githubusercontent.com")) {
        const path = decodeURIComponent(url.split("/fixed/")[1]);
        assert.ok(Object.hasOwn(files, path), `Unexpected download: ${path}`);
        return new Response(files[path]);
      }
      return Response.json({ default_branch: "main" });
    },
  );
  assert.equal(result.registry, "core");
  assert.equal(
    result.files["src/prototype/file.js"],
    files["src/prototype/file.js"],
  );
  assert.equal(Object.getPrototypeOf(result.files), null);
  assert.equal(Object.keys(result.files).length, 3);
});

test("Unavailable selected submodules are omitted without downloading other repositories", async () => {
  for (const provider of ["github", "gitlab"]) {
    const files = { "docs/facets/a.yaml": "id: demo/reader/start", "src/main.js": "// source" };
    const tree = [...Object.keys(files).map(path => ({ path, type: "blob", mode: "100644" })),
      { path: "vendor/private", type: "commit", mode: "160000" }];
    const result = await readRepository({ provider, repo: "org/private", base: "old" }, async url => {
      assert.ok(!url.includes("vendor/private"), "Must not fetch a submodule");
      if (url.includes("/commits/")) return Response.json({ sha: "fixed", id: "fixed" });
      if (url.includes("/trees/")) return Response.json({ tree });
      if (url.includes("/repository/tree")) return Response.json(tree);
      if (url.includes("raw.githubusercontent.com")) return new Response(files[url.split("/fixed/")[1]]);
      if (url.includes("/repository/files/")) return new Response(files[decodeURIComponent(url.split("/files/")[1].split("/raw?")[0])]);
      return Response.json({ default_branch: "main" });
    });
    assert.equal(result.files["src/main.js"], files["src/main.js"]);
    assert.deepEqual(result.excludedSubmodules, ["vendor/private"]);
    assert.deepEqual(result.before.excludedSubmodules, ["vendor/private"]);
  }
});
