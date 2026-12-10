# Verifying the browser extension

The automated checks cover GitHub and GitLab authorization, PKCE callback and
state, token lifetime, scoped grants, instance separation, cancellation, cache
behavior, file and rate limits, manifests, manifest messages per language,
deterministic archive packaging, extension labels in English and German,
session-bound routing and results, session-storage use, and the scanner: native
Go and browser-memory WASM produce the same corpus, anchors and baseline drift.

## Reproduction

Install the pinned dependencies, then run from the repository root:

```sh
pnpm --dir frontend install --frozen-lockfile
npm ci --prefix browser
npm test --prefix browser
pnpm --dir frontend typecheck
pnpm --dir frontend lint
pnpm --dir frontend test:coverage --runInBand
npm run build --prefix browser
npm run package --prefix browser
```

Load `browser/dist/extension` unpacked in Chromium (`chrome://extensions`, Developer
mode) and open `https://github.com/facet-framework/core#facet-atlas`. For Firefox
load `browser/dist/firefox/manifest.json` from the complete folder. For private
GitLab follow `GITLAB.md`; for private GitHub follow `GITHUB-APP.md`.
