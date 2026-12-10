import { execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  chmodSync,
} from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("../../", import.meta.url));
const patches = fileURLToPath(
  new URL("../scanner/core-compat/", import.meta.url),
);
const manifest = JSON.parse(readFileSync(join(patches, "patches.json")));
const module = "github.com/facet-framework/core";
/**
 * Accepts the Core module go.mod selects only when its version is the one the
 * patches were written for and its downloaded content (the go.sum `h1:` hash)
 * is one of the allowed sources in patches.json. A source is either the
 * published tag or the source a `replace` selects; the content hash identifies
 * it without naming where it is hosted.
 */
export function verifyCoreSource(selected, info, compat = manifest) {
  const effective = selected.Replace ?? selected;
  const allowed = compat.sources.some(
    (source) =>
      source.version === effective.Version && source.sum === info.Sum,
  );
  if (
    selected.Path !== module ||
    selected.Version !== compat.version ||
    !allowed
  )
    throw new Error(
      `Browser scanner compatibility requires ${module}@${compat.version} from an allowed source; got ${effective.Version} (${info.Sum})`,
    );
  return effective;
}
export function buildScanner(
  output,
  {
    wasm = false,
    goMod = join(root, "go.mod"),
    goSum = join(root, "go.sum"),
  } = {},
) {
  const temp = mkdtempSync(join(tmpdir(), "facet-browser-core-"));
  try {
    // Resolve Core through a copy of the module files, so neither the
    // repository's go.mod/go.sum nor the module cache changes.
    const modfile = join(temp, "go.mod");
    cpSync(goMod, modfile);
    if (existsSync(goSum)) cpSync(goSum, join(temp, "go.sum"));
    const go = (args) =>
      JSON.parse(
        execFileSync("go", [...args, `-modfile=${modfile}`, "-json", module], {
          cwd: root,
          encoding: "utf8",
        }),
      );
    const selected = go(["list", "-m", "-mod=mod"]);
    const info = go(["mod", "download"]);
    verifyCoreSource(selected, info);
    const core = join(temp, "core");
    cpSync(info.Dir, core, { recursive: true });
    for (const [path, sha] of Object.entries(manifest.excludeJS)) {
      const target = join(core, path),
        source = readFileSync(target, "utf8");
      if (createHash("sha256").update(source).digest("hex") !== sha)
        throw new Error(`Core compatibility patch no longer matches ${path}`);
      chmodSync(target, 0o644);
      writeFileSync(
        target,
        source.replace("//go:build !windows", "//go:build !windows && !js"),
      );
    }
    for (const path of manifest.add) {
      const target = join(core, path);
      mkdirSync(dirname(target), { recursive: true });
      chmodSync(dirname(target), 0o755);
      writeFileSync(target, readFileSync(join(patches, path + ".txt")));
    }
    execFileSync(
      "go",
      ["mod", "edit", `-modfile=${modfile}`, `-replace=${module}=${core}`],
      { cwd: root },
    );
    execFileSync(
      "go",
      [
        "build",
        "-tags=facet_browser",
        "-mod=mod",
        `-modfile=${modfile}`,
        "-trimpath",
        "-ldflags=-s -w",
        "-o",
        resolve(output),
        "./browser/scanner",
      ],
      {
        cwd: root,
        stdio: "inherit",
        env: {
          ...process.env,
          ...(wasm ? { GOOS: "js", GOARCH: "wasm" } : {}),
        },
      },
    );
  } finally {
    removeTemp(temp);
  }
}

// The copy inherits the module cache's read-only modes, so rmSync alone fails
// with EACCES and leaves the copy behind in the temp directory. Restore owner
// write permission on every directory first, then remove the tree.
function removeTemp(path) {
  execFileSync("chmod", ["-R", "u+w", path]);
  rmSync(path, { recursive: true, force: true });
}
