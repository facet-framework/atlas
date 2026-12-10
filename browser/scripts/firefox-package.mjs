import { manifestFor } from "../extension/manifest.mjs";
import { cp, writeFile } from "node:fs/promises";
export async function packageFirefox() {
  await cp("dist/extension", "dist/firefox", { recursive: true });
  const path = "dist/firefox/manifest.json";
  const manifest = manifestFor("firefox");
  await writeFile(path, JSON.stringify(manifest, null, 2));
}
if (process.argv[1]?.endsWith("/firefox-package.mjs")) await packageFirefox();
