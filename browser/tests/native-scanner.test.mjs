import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  rmSync,
} from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { webcrypto } from "node:crypto";
import { memoryFS } from "../runtime/memory-fs.mjs";
import { buildScanner } from "../scripts/build-scanner.mjs";
const call = (fs, name, ...args) =>
  new Promise((resolve, reject) =>
    fs[name](...args, (error, value) =>
      error ? reject(error) : resolve(value),
    ),
  );
test("Memory filesystem preserves binary bytes, rejects repository writes and validates paths", async () => {
  const memory = memoryFS({
    files: { "prototype/demo.txt": "hello" },
    binaries: { "sample.bin": btoa(String.fromCharCode(0, 128, 255)) },
  });
  const fd = await call(memory.fs, "open", "/repository/sample.bin", 0, 0);
  const out = new Uint8Array(3);
  assert.equal(await call(memory.fs, "read", fd, out, 0, 3, null), 3);
  assert.deepEqual([...out], [0, 128, 255]);
  await call(memory.fs, "close", fd);
  await assert.rejects(
    call(memory.fs, "open", "/repository/sample.bin", 1, 0),
    { code: "EROFS" },
  );
  await assert.rejects(call(memory.fs, "stat", "/missing"), { code: "ENOENT" });
  assert.throws(
    () => memoryFS({ files: { "../escape": "bad" } }),
    /Invalid repository path/,
  );
});
test("Scanner on browser-style memory FS matches native corpus and baseline drift", async () => {
  const temp = mkdtempSync(join(tmpdir(), "facet-native-scan-")),
    timers = new Set();
  try {
    const root = join(temp, "repository");
    const record = (id) =>
      `schema_version: "0.1"\nid: demo/reader/${id}\nlifecycle: active\nintent:\n  summary: Browser scanner fixture\n`;
    const anchor = (id) =>
      `// ${"@facet"}: demo/reader/${id}\n// @facet-role: primary\n`;
    const input = {
      excludedSubmodules: ["vendor/private"],
      commit: "new",
      baseRef: "before",
      baseCommit: "old",
      files: {
        ".facetrc.yaml": "records: docs/facets\nsources: [src, vendor/private]\n",
        ".facetignore": "ignored/\n",
        "docs/facets/features/start.yaml": record("start"),
        "docs/facets/features/lost.yaml": record("lost"),
        "src/prototype/start.js": anchor("start") + "export const v=2;\n",
        "ignored/skip.js": anchor("start"),
      },
    };
    input.before = {
      files: {
        ...input.files,
        "src/prototype/start.js": anchor("start") + "export const v=1;\n",
        "src/lost.js": anchor("lost"),
      },
    };
    for (const [path, data] of Object.entries(input.files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), data);
    }
    writeFileSync(join(temp, "input.json"), JSON.stringify(input));
    buildScanner(join(temp, "native"));
    buildScanner(join(temp, "scanner.wasm"), { wasm: true });
    execFileSync(join(temp, "native"), [
      root,
      join(temp, "input.json"),
      join(temp, "native.json"),
    ]);
    const native = JSON.parse(
      readFileSync(join(temp, "native.json"), "utf8").replaceAll(
        root,
        "/repository",
      ),
    );
    const memory = memoryFS(input);
    const sandbox = {
      fs: memory.fs,
      process: memory.process,
      path: memory.path,
      crypto: webcrypto,
      performance,
      TextEncoder,
      TextDecoder,
      Uint8Array,
      WebAssembly,
      console,
      setTimeout: (fn, ms) => {
        const id = setTimeout(fn, ms);
        timers.add(id);
        return id;
      },
      clearTimeout,
    };
    const goroot = execFileSync("go", ["env", "GOROOT"], {
      encoding: "utf8",
    }).trim();
    vm.runInNewContext(
      readFileSync(join(goroot, "lib/wasm/wasm_exec.js"), "utf8"),
      sandbox,
    );
    const go = new sandbox.Go();
    go.argv = ["scanner.wasm", "/repository", "/input.json", "/corpus.json"];
    go.env = { TMPDIR: "/tmp" };
    let code;
    go.exit = (value) => {
      code = value;
    };
    const { instance } = await WebAssembly.instantiate(
      readFileSync(join(temp, "scanner.wasm")),
      go.importObject,
    );
    await go.run(instance);
    assert.equal(code, 0);
    const result = JSON.parse(memory.read("/corpus.json"));
    delete native.scan.scannedAt;
    delete result.scan.scannedAt;
    assert.deepEqual(result, native);
    assert.deepEqual(result.excludedSubmodules, ["vendor/private"]);
    assert.equal(result.scan.drift[0].id, "demo/reader/start");
    assert.ok(
      result.scan.referenceChanges.some(
        (entry) => entry.id === "demo/reader/lost",
      ),
    );
    // If every configured source is unavailable, do not broaden the scan to the repository.
    input.files[".facetrc.yaml"] = "records: docs/facets\nsources: [vendor/private]\n";
    writeFileSync(join(root, ".facetrc.yaml"), input.files[".facetrc.yaml"]);
    writeFileSync(join(temp, "input.json"), JSON.stringify(input));
    execFileSync(join(temp, "native"), [root, join(temp, "input.json"), join(temp, "partial.json")]);
    const partial = JSON.parse(readFileSync(join(temp, "partial.json"), "utf8"));
    assert.equal(Object.keys(partial.records).length, 2);
    assert.equal(partial.scan.files, 0);
    assert.deepEqual(partial.excludedSubmodules, ["vendor/private"]);
  } finally {
    for (const timer of timers) clearTimeout(timer);
    rmSync(temp, { recursive: true, force: true });
  }
});
