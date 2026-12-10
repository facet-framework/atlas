import { buildScanner } from "../scripts/build-scanner.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { resolve, join, dirname } from "node:path";
import { execFileSync } from "node:child_process";

test("Go WASM scanner matches native corpus, finds anchors and compares pinned snapshots", () => {
  const temp = mkdtempSync(join(tmpdir(), "facet-browser-scan-"));
  try {
    const root = join(temp, "repository");
    const record = (id) =>
      `schema_version: "0.1"\nid: demo/reader/${id}\nlifecycle: active\nintent:\n  summary: Test\n`;
    const anchor = (id) =>
      `// ${"@facet"}: demo/reader/${id}\n// @facet-role: primary\n`;
    const files = {
      ".facetrc.yaml": "records: docs/facets\n",
      ".facetignore": "ignored/\n",
      "docs/facets/features/start.yaml": record("start"),
      "docs/facets/features/lost.yaml": record("lost"),
      "src/start.js": anchor("start") + "export const value = 2;\n",
      "ignored/skip.js": anchor("start"),
    };
    for (const [p, data] of Object.entries(files)) {
      mkdirSync(dirname(join(root, p)), { recursive: true });
      writeFileSync(join(root, p), data);
    }
    const before = {
      ...files,
      "src/start.js": anchor("start") + "export const value = 1;\n",
      "src/lost.js": anchor("lost"),
    };
    const input = join(temp, "input.json"),
      output = join(temp, "corpus.json");
    writeFileSync(
      input,
      JSON.stringify({
        files,
        commit: "new-commit",
        baseRef: "v1",
        baseCommit: "old-commit",
        before: { files: before },
      }),
    );
    const binary = join(temp, "scanner"),
      wasm = join(temp, "scanner.wasm");
    buildScanner(binary);
    execFileSync(binary, [root, input, output]);
    const native = JSON.parse(readFileSync(output));
    buildScanner(wasm, { wasm: true });
    const goroot = execFileSync("go", ["env", "GOROOT"], {
      encoding: "utf8",
    }).trim();
    execFileSync(
      process.execPath,
      [join(goroot, "lib/wasm/wasm_exec_node.js"), wasm, root, input, output],
      { env: { PATH: process.env.PATH } },
    );
    const result = JSON.parse(readFileSync(output));
    delete native.scan.scannedAt;
    delete result.scan.scannedAt;
    assert.deepEqual(result, native);
    assert.equal(result.scan.anchors["demo/reader/start"].length, 1);
    assert.equal(
      result.scan.anchors["demo/reader/start"][0].path,
      "src/start.js",
    );
    assert.ok(
      ![...result.scan.anchoredFiles, ...result.scan.unanchoredFiles].some(
        (f) => f.path.startsWith("ignored/"),
      ),
    );
    assert.equal(result.scan.driftBaseline.status, "ok");
    assert.equal(result.scan.driftBaseline.commit, "old-commit");
    assert.equal(result.scan.drift[0].id, "demo/reader/start");
    assert.ok(
      result.scan.referenceChanges.some((r) => r.id === "demo/reader/lost"),
    );
    writeFileSync(input, JSON.stringify({ files, commit: "new-commit" }));
    execFileSync(binary, [root, input, output]);
    const unchanged = JSON.parse(readFileSync(output));
    assert.equal(unchanged.scan.driftBaseline.kind, "head");
    assert.deepEqual(unchanged.scan.drift, []);
    assert.deepEqual(unchanged.scan.referenceChanges, []);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});
