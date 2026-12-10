# Pinned Core compatibility

Core `v0.1.0-rc.8` supplies the registry and corpus APIs, but its native process
helpers do not compile for `js/wasm` and it does not expose a constructor for
comparing in-memory snapshots. The browser scanner needs both capabilities.

`browser/scripts/build-scanner.mjs` resolves Core through a temporary copy of
`go.mod`/`go.sum` and accepts it only when

- go.mod requires exactly `version` from `patches.json`, and
- the module it downloads, with or without a `replace`, matches one entry of
  `sources`: that entry's version and the go.sum content hash (`h1:`) of the
  module, which `go mod download -json` reports as `Sum`.

Atlas uses the published tag. The builder also checks the SHA-256 of each patched
file, so a modified file fails validation even if the manifest accepts the module
hash. The builder copies the module into a temporary directory and applies these
changes:

- Exclude four Unix process/locking helpers from JS builds.
- Supply WASM stubs: locking fails explicitly and process execution remains
  unsupported by `os/exec`.
- Add `SnapshotChangeSet`, which constructs a normal Core change set from two
  validated file maps and retains before-anchor evidence for deleted links.

A temporary modfile selects that copy for the scanner build. Neither the module
cache nor the repository's `go.mod`/`go.sum` is changed. The temporary copy and
modfile are removed in `finally`, including failed builds. The copy inherits the
module cache's read-only modes, so owner write permission is restored first. Native test scanners
use the same constructor; WASM scanners additionally use the platform stubs.

The scanner entry point is selected with the `facet_browser` build tag. Normal
Atlas Go builds therefore use the Core module `go.mod` selects, unpatched. Run scanner
builds through the helper, not directly with `go build ./browser/scanner`.

### Allowing another Core source

When go.mod selects a different Core source (a new `replace` target or a new
published tag), add one line to `sources` in `patches.json`:

```json
{"version": "<module version go list -m reports>", "sum": "<h1: hash from go.sum or go mod download -json>"}
```

If go.mod requires a new Core version, also change `version`, then run
`npm test --prefix browser`: a changed patched file fails its SHA-256 check and
needs a reviewed patch update. Remove sources nobody selects any more.

The compatibility layer is bound to the pinned Core version and is reviewed
with every Core change. Original Core source keeps
its Apache-2.0 license; these additions are part of Atlas under the repository
license. Tests verify native/WASM corpus parity and baseline drift behavior.
