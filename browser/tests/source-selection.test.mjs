import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { execFileSync } from "node:child_process";
import { buildScanner } from "../scripts/build-scanner.mjs";
import {
  sourceSelection,
  parseIgnore,
  decidingPattern,
  gitModuleFolders,
} from "../repository/source-selection.mjs";

// Each vector is a small repository. The scanner needs a configuration and a
// record to run, so every vector gets the same two.
const vectors = JSON.parse(
  readFileSync(new URL("./fixtures/source-selection-vectors.json", import.meta.url), "utf8"),
);
function vectorRepository(vector) {
  const sources = vector.sources ? `sources:\n${vector.sources.map((s) => `  - ${s}\n`).join("")}` : "";
  return {
    ".facetrc.yaml": `records: docs/facets\n${sources}`,
    "docs/facets/features/demo.yaml":
      'schema_version: "0.1"\nid: demo/reader/demo\nlifecycle: active\nintent:\n  summary: Test\n',
    ...vector.files,
  };
}
async function portSelection(vector) {
  const files = vectorRepository(vector);
  const { selected } = await sourceSelection(Object.keys(files), vector.sources ?? ["."], async (path) => files[path]);
  return [...selected].sort();
}

test("the ported selection returns every vector's expected files", async () => {
  for (const vector of vectors)
    assert.deepEqual(await portSelection(vector), [...vector.expected].sort(), vector.name);
});

test("the walk reads only the ignore files of directories it enters", async () => {
  const files = {
    ".facetignore": "vendor/\n",
    "vendor/.gitignore": "*\n",
    "vendor/lib.js": "",
    "src/.gitignore": "*.log\n",
    "src/a.js": "",
  };
  const read = [];
  const { selected, consulted } = await sourceSelection(Object.keys(files), ["."], async (path) => {
    read.push(path);
    return files[path];
  });
  assert.deepEqual([...consulted].sort(), [".facetignore", "src/.gitignore"]);
  assert.deepEqual(read.sort(), [".facetignore", "src/.gitignore"]);
  assert.deepEqual([...selected].sort(), [".facetignore", "src/.gitignore", "src/a.js"]);
});

test("a missing source root selects nothing", async () => {
  const { selected } = await sourceSelection(["src/a.js"], ["lib"], async () => "");
  assert.equal(selected.size, 0);
});

test("the matcher answers single patterns as the original does", () => {
  const decide = (text, path, dir = false) => {
    const pattern = decidingPattern(parseIgnore(text), path, dir);
    return pattern ? (pattern.negated ? "include" : "ignore") : "none";
  };
  assert.equal(decide("*.png", "a/b/c.png"), "ignore");
  assert.equal(decide("*.png\n!c.png", "a/b/c.png"), "include");
  assert.equal(decide("build/", "build"), "none");
  assert.equal(decide("build/", "build", true), "ignore");
  assert.equal(decide("/gen*", "gen/x/y.js"), "ignore");
  assert.equal(decide("lib/x.js", "src/lib/x.js"), "none");
  assert.equal(decide("**/fixtures", "a/b/fixtures", true), "ignore");
  assert.equal(decide("a/**/b", "a/b", true), "ignore");
  assert.equal(decide("# comment", "# comment"), "none");
  assert.equal(decide("\\#x", "#x"), "ignore");
  assert.equal(decide("foo   ", "foo"), "ignore");
  assert.equal(decide("!foo ", "foo"), "none");
  assert.deepEqual(gitModuleFolders('[submodule "a"]\n\tpath = lib/a \r\n  path=b\nxpath = c\n'), ["lib/a", "b"]);
});

test("every vector matches the scan selection of the native scanner", () => {
  const temp = mkdtempSync(join(tmpdir(), "facet-source-selection-"));
  try {
    const binary = join(temp, "scanner");
    buildScanner(binary);
    vectors.forEach((vector, index) => {
      const root = join(temp, `repository-${index}`);
      const files = vectorRepository(vector);
      for (const [path, data] of Object.entries(files)) {
        mkdirSync(dirname(join(root, path)), { recursive: true });
        writeFileSync(join(root, path), data);
      }
      const input = join(temp, `input-${index}.json`),
        output = join(temp, `corpus-${index}.json`);
      writeFileSync(input, JSON.stringify({ files, commit: "commit" }));
      execFileSync(binary, [root, input, output], { stdio: ["ignore", "ignore", "pipe"] });
      const scan = JSON.parse(readFileSync(output, "utf8")).scan;
      const walked = [...scan.anchoredFiles, ...scan.unanchoredFiles].map((f) => f.path).sort();
      assert.deepEqual(walked, [...vector.expected].sort(), vector.name);
    });
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});
