import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("The local chat guide downloads the Atlas release the extension was built with", () => {
  const guide = readFileSync(
    new URL("../extension/reader/local-chat-guide.jsx", import.meta.url),
    "utf8",
  );
  const { version } = JSON.parse(
    readFileSync(new URL("../../frontend/package.json", import.meta.url)),
  );
  assert.match(version, /^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/);
  assert.match(
    guide,
    /import \{ version as release \} from "\.\.\/\.\.\/\.\.\/frontend\/package\.json";/,
  );
  // No release number is written into the guide itself.
  assert.doesNotMatch(guide, /["'`]v?\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?["'`]/);
});
