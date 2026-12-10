import { buildScanner, verifyCoreSource } from "../scripts/build-scanner.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const repository = fileURLToPath(new URL("../../", import.meta.url));
const compat = JSON.parse(
  readFileSync(new URL("../scanner/core-compat/patches.json", import.meta.url)),
);
const core = "github.com/facet-framework/core";
const published = compat.sources.find((s) => s.version === compat.version);

// The Core copy comes from the read-only Go module cache. Every build must
// still remove it completely, or each build leaves megabytes behind in /tmp.
test("Scanner build removes its read-only Core copy from the temp directory", () => {
  const outer = mkdtempSync(join(tmpdir(), "facet-browser-build-"));
  const scratch = join(outer, "tmp");
  const previous = process.env.TMPDIR;
  try {
    mkdirSync(scratch);
    process.env.TMPDIR = scratch;
    assert.equal(tmpdir(), scratch);
    const binary = join(outer, "scanner");
    buildScanner(binary);
    assert.ok(existsSync(binary));
    assert.deepEqual(readdirSync(scratch), []);
  } finally {
    if (previous === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = previous;
    // A failed assertion may leave the read-only copy; make it removable.
    execFileSync("chmod", ["-R", "u+w", outer]);
    rmSync(outer, { recursive: true, force: true });
  }
});

test("Core is accepted only at the patched version from an allowed source", () => {
  const replaced = {
    version: "v0.0.0-20260101000000-abc123def456",
    sum: "h1:replacement=",
  };
  const allowed = { ...compat, sources: [...compat.sources, replaced] };
  // The published tag without a replace.
  assert.equal(
    verifyCoreSource(
      { Path: core, Version: compat.version },
      { Sum: published.sum },
    ).Version,
    compat.version,
  );
  // A replace that selects an allowed source.
  assert.equal(
    verifyCoreSource(
      {
        Path: core,
        Version: compat.version,
        Replace: { Path: "example.test/core", Version: replaced.version },
      },
      { Sum: replaced.sum },
      allowed,
    ).Version,
    replaced.version,
  );
  // Same version with other content, another version, or another module.
  for (const [selected, info] of [
    [{ Path: core, Version: compat.version }, { Sum: "h1:other=" }],
    [{ Path: core, Version: "v0.1.0-rc.4" }, { Sum: published.sum }],
    [{ Path: "example.test/core", Version: compat.version }, { Sum: published.sum }],
    [
      {
        Path: core,
        Version: compat.version,
        Replace: { Path: "example.test/core", Version: published.version },
      },
      { Sum: replaced.sum },
    ],
  ])
    assert.throws(() => verifyCoreSource(selected, info), /allowed source/);
});

test("The scanner builds from a go.mod that requires the published Core without a replace", () => {
  const outer = mkdtempSync(join(tmpdir(), "facet-browser-public-"));
  try {
    const goMod = join(outer, "go.mod");
    const source = readFileSync(join(repository, "go.mod"), "utf8");
    const published = source
      .split("\n")
      .filter((line) => !/^replace\s+github\.com\/facet-framework\/core\b/.test(line))
      .join("\n");
    assert.ok(published.includes(`${core} ${compat.version}\n`));
    assert.doesNotMatch(published, /^replace\s+github\.com\/facet-framework\/core/m);
    writeFileSync(goMod, published);
    const binary = join(outer, "scanner");
    buildScanner(binary, { goMod, goSum: join(outer, "go.sum") });
    assert.ok(existsSync(binary));
    // The published Core reads a repository; the scanner judges no test results.
    const root = join(outer, "repository");
    const files = {
      ".facetrc.yaml": "records: docs/facets\nextensions:\n  knowledge: [knowledge]\n",
      "docs/facets/features/start.yaml":
        'schema_version: "0.1"\nid: demo/reader/start\nlifecycle: active\nintent:\n  summary: Test\n',
      "docs/facets/features/start.knowledge.yaml":
        'schema_version: "0.1"\nextends: demo/reader/start\nknowledge:\n  discoverability:\n    question: Where?\n    answer: Here.\n',
      "docs/facets/features/start.notes.yaml": 'extends: demo/reader/start\n',
      "docs/facets/features/broken.yaml":
        'schema_version: "0.1"\nid: demo/reader/broken\nlifecycle: active\nintent:\n  summary: Test\n',
      // Not valid YAML: the snapshot still completes and carries the text.
      "docs/facets/features/broken.knowledge.yaml": "knowledge: [unclosed\n",
    };
    for (const [path, data] of Object.entries(files)) {
      mkdirSync(join(root, path, ".."), { recursive: true });
      writeFileSync(join(root, path), data);
    }
    const input = join(outer, "input.json"),
      output = join(outer, "corpus.json");
    writeFileSync(
      input,
      JSON.stringify({ files, commit: "c".repeat(40) }),
    );
    execFileSync(binary, [root, input, output]);
    const corpus = JSON.parse(readFileSync(output, "utf8"));
    assert.match(JSON.stringify(corpus.records), /demo\/reader\/start/);
    // An extension file is no record: it travels under its main record.
    assert.deepEqual(Object.keys(corpus.records).sort(), [
      "docs/facets/features/broken.yaml",
      "docs/facets/features/start.yaml",
    ]);
    assert.equal(
      corpus.recordExtensions["docs/facets/features/broken.yaml"].knowledge,
      "knowledge: [unclosed\n",
    );
    assert.match(
      corpus.recordExtensions["docs/facets/features/start.yaml"].knowledge,
      /extends: demo\/reader\/start/,
    );
    // A suffix .facetrc.yaml does not declare is neither: it is reported.
    assert.deepEqual(
      corpus.recordExtensionErrors.map((e) => e.path),
      ["docs/facets/features/start.notes.yaml"],
    );
    assert.equal(corpus.evidence, undefined);
  } finally {
    execFileSync("chmod", ["-R", "u+w", outer]);
    rmSync(outer, { recursive: true, force: true });
  }
});
