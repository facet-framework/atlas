import { buildScanner } from "./build-scanner.mjs";
import { execFileSync } from "node:child_process";
import {
  MANIFEST_LANGUAGES,
  manifestFor,
  manifestMessages,
} from "../extension/manifest.mjs";
import { build } from "esbuild";
import { mkdir, writeFile, copyFile, cp, rm, readFile } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { createRequire } from "node:module";
const atlas = resolve(process.env.ATLAS_SOURCE || "../frontend");
const requireAtlas = createRequire(resolve(atlas, "package.json"));
for (const dir of ["dist/extension", "dist/firefox"])
  await rm(dir, { recursive: true, force: true });
await mkdir("dist/extension", { recursive: true });
// Extension scripts outside the reader need only the browser areas of the
// Atlas catalogues; the full catalogues stay in the reader bundle.
const extensionLabels = {
  name: "extension-labels",
  setup(build) {
    build.onLoad(
      { filter: /[\\/]frontend[\\/]src[\\/]i18n[\\/]locales[\\/][a-z-]+\.json$/ },
      async (args) => {
        const catalogue = JSON.parse(await readFile(args.path, "utf8"));
        const ui = Object.fromEntries(
          Object.entries(catalogue.ui).filter(([area]) =>
            /^browser-(extension|repository|runtime|overlay)(-|$)/.test(area),
          ),
        );
        return { contents: JSON.stringify({ ui }), loader: "json" };
      },
    );
  },
};
const browser = {
  bundle: true,
  platform: "browser",
  target: "chrome120",
  logLevel: "info",
  define: { __ATLAS_NATIVE_WASM__: "true" },
};
await build({
  ...browser,
  entryPoints: [
    "extension/account.mjs",
    "extension/hosts/content.mjs",
    "extension/background.mjs",
  ],
  outdir: "dist/extension",
  entryNames: "[name]",
  plugins: [extensionLabels],
});
// The overlay: content script, pinned panel, toolbar popup and the offscreen
// document that runs its scanner on Chromium.
await build({
  ...browser,
  entryPoints: {
    "overlay-content": "overlay/content.mjs",
    panel: "overlay/panel.mjs",
    layer: "overlay/layer.mjs",
    scan: "overlay/scan.mjs",
  },
  outdir: "dist/extension",
  loader: { ".css": "text" },
  plugins: [extensionLabels],
});
await build({
  ...browser,
  entryPoints: { popup: "overlay/popup.mjs" },
  outdir: "dist/extension",
  format: "esm",
  plugins: [extensionLabels],
});
const overlayCss = await readFile("overlay/overlay.css", "utf8");
await writeFile(
  "dist/extension/panel.css",
  overlayCss +
    "\nhtml, body { margin: 0; height: 100%; background: transparent; }\n.fx-theme { height: 100%; }\n",
);
await writeFile(
  "dist/extension/layer.css",
  overlayCss + "\n" + (await readFile("overlay/layer.css", "utf8")),
);
await writeFile(
  "dist/extension/popup.css",
  overlayCss + "\n" + (await readFile("overlay/popup.css", "utf8")),
);
const page = (title, body, { style } = {}) =>
  `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title>${style ? `<link rel="stylesheet" href="${style}">` : ""}</head><body>${body}</body></html>`;
await writeFile(
  "dist/extension/panel.html",
  page("FACET Inspect", '<div class="fx-theme"></div><script src="panel.js"></script>', { style: "panel.css" }),
);
await writeFile(
  "dist/extension/layer.html",
  page("FACET Atlas", '<div class="fx-theme fx-reader"></div><script src="layer.js"></script>', { style: "layer.css" }),
);
await writeFile(
  "dist/extension/popup.html",
  page("FACET Inspect", '<div class="fx-theme fx-popup"></div><script type="module" src="popup.js"></script>', { style: "popup.css" }),
);
await writeFile(
  "dist/extension/scan.html",
  page("FACET Inspect scanner", '<script src="scan.js"></script>'),
);
await build({
  ...browser,
  entryPoints: ["extension/reader/reader.jsx"],
  outfile: "dist/extension/reader.js",
  jsx: "automatic",
  define: {
    "process.env.NODE_ENV": '"production"',
    __ATLAS_NATIVE_WASM__: "true",
  },
  nodePaths: [resolve(atlas, "node_modules"), resolve("node_modules")],
  tsconfig: resolve(atlas, "tsconfig.json"),
  alias: {
    "@atlas": resolve(atlas, "src"),
    "@": resolve(atlas, "src"),
    react: dirname(requireAtlas.resolve("react/package.json")),
    "react-dom": dirname(requireAtlas.resolve("react-dom/package.json")),
  },
});
buildScanner(resolve("dist/extension", "scanner.wasm"), { wasm: true });
const goroot = execFileSync("go", ["env", "GOROOT"], {
  encoding: "utf8",
}).trim();
await copyFile(
  resolve(goroot, "lib/wasm/wasm_exec.js"),
  "dist/extension/wasm_exec.js",
);
await copyFile(resolve(goroot, "LICENSE"), "dist/extension/GO-LICENSE");
await build({
  ...browser,
  entryPoints: ["runtime/native-worker.mjs"],
  outfile: "dist/extension/native-worker.js",
  plugins: [extensionLabels],
});
for (const language of MANIFEST_LANGUAGES) {
  await mkdir(`dist/extension/_locales/${language}`, { recursive: true });
  await writeFile(
    `dist/extension/_locales/${language}/messages.json`,
    JSON.stringify(manifestMessages(language), null, 2),
  );
}
await writeFile(
  "dist/extension/manifest.json",
  JSON.stringify(manifestFor("chromium"), null, 2),
);
await writeFile(
  "dist/extension/reader.html",
  '<!doctype html><html data-atlas-host="extension"><head><meta charset="utf-8"><title>FACET Atlas</title><link rel="stylesheet" href="reader.css"></head><body><div id="atlas"></div><script src="reader.js"></script></body></html>',
);
await copyFile("extension/account.html", "dist/extension/account.html");
await build({
  entryPoints: ["extension/account.css"],
  bundle: true,
  minify: true,
  outfile: "dist/extension/account.css",
});
await copyFile(
  "node_modules/@primer/css/LICENSE",
  "dist/extension/PRIMER-LICENSE",
);
await copyFile("../LICENSE", "dist/extension/LICENSE");
await copyFile("../NOTICE", "dist/extension/NOTICE");
await copyFile("../THIRD_PARTY.json", "dist/extension/THIRD_PARTY.json");
await cp("../THIRD_PARTY_LICENSES", "dist/extension/THIRD_PARTY_LICENSES", {
  recursive: true,
});
await (await import("./firefox-package.mjs")).packageFirefox();
