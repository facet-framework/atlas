# Atlas browser integration

The FACET Atlas Manifest V3 extension embeds the shared Atlas reader in GitHub
repository navigation and GitLab project pages. Public repositories need no
sign-in. Private GitHub repositories require the official FACET GitHub App,
a device-flow connection and explicit session grants. Private GitLab uses a
per-instance public OAuth application with PKCE; see [GITLAB.md](GITLAB.md).

## Build and run

Use the Node version from the repository's `.nvmrc`, pnpm 10.33.0 and Go 1.27.5.
From the repository root:

```sh
pnpm --dir frontend install --frozen-lockfile
npm ci --prefix browser
npm test --prefix browser
npm run build --prefix browser
```

The default build uses a browser-native WASM worker and produces
`browser/dist/extension` and `browser/dist/firefox`. No local runtime server
or additional runtime tab is required. The extension bundles the Go scanner and
its matching runtime shim.

- Chromium: open `chrome://extensions`, enable Developer mode and load
  `browser/dist/extension` as an unpacked extension.
- Firefox: open `about:debugging#/runtime/this-firefox`, load a temporary add-on
  and select `browser/dist/firefox/manifest.json`. Copy the **entire folder** to
  the machine running Firefox; the manifest alone is insufficient. The extension requests no tab-hide permission.

On a repository page, select **Atlas** or append `#facet-atlas/records` to the
URL. GitHub also supports `/OWNER/REPO/atlas/records`; GitLab supports
`/GROUP/PROJECT/-/atlas/records`. An Atlas hash does not make organization settings
or other non-repository pages eligible. Pull-request pages read the
repository's selected/default revision, not the pull-request head automatically.

## Components

| Directory | Responsibility |
| --- | --- |
| `extension/` | Background relay, manifest, connection page and access gate |
| `extension/hosts/` | Forge navigation, deep links and mobile hosting |
| `extension/hosts/github/` | GitHub page recognition, app identity, authorization and access checks |
| `extension/reader/` | Shared reader entry point and reconnecting extension transport |
| `overlay/` | FACET Inspect: toolbar popup, page overlay, pinned panel and its background service |
| `repository/` | Authorized, bounded, commit-pinned snapshot downloads and chunk transfer |
| `runtime/` | Native WASM worker and memory filesystem |
| `scanner/` | Go/WASM entry point over the shared Core corpus and drift APIs |
| `scripts/` | Builds and Firefox packaging |
| `tests/` | Routing, authorization, transport, runtime ownership and scanner regressions |

The reader comes from `../frontend`; there is no second Atlas implementation.
Visible extension text comes from the same catalogues
(`frontend/src/i18n/locales`, keys `ui.browser-*`): extension pages follow the
reader's saved language, content scripts and the background worker the browser's
language, and the manifest description and action title are written to
`_locales/` at build time. Developer diagnostics stay English.
The browser scanner's Core compatibility patches are documented in
[`scanner/core-compat/README.md`](scanner/core-compat/README.md).

## Repository selection and measurement

`.facetrc.yaml` selects the registry layout. Without configuration the records
root is `docs/facets`. For multiple registries the default is Core's primary
registry, the first name in sorted order; `registries: {}` names none and is a
single registry. Query parameters select alternatives:

- `facet-registry=NAME`: choose a named registry. A `.facetrc.yaml` without
  named `registries` has a single registry, which Core names `""`: a name given here
  or in a pairing, or `.facetrc`'s own `name`, is ignored, and a reference or
  token target naming any registry is not accepted there. This holds for a
  local `facet ui` pairing too. With declared `registries` a local pairing
  takes the registry `facet ui` reports serving in its repository state
  (`registry`, set by `facet ui --registry`) when it is one of them, and otherwise Core's primary registry, the first name in
  sorted order.
- `facet-ref=REF`: pin a branch, tag or commit instead of the default branch.
- `facet-base=REF`: compare against another commit-pinned snapshot for drift.

A local `facet ui` over a `workspace:` started without `--registry` shows
every product in one corpus. Its `.facetrc` declares no registries and its
repository state reports the registry `""`; the corpus names the products
instead, under `workspace.products`: each product's name, the local registry
name its own source uses (`""` for a single registry) and the ids of its
records. There a reference needs no prefix, since record ids are unique in the
workspace. A prefix may be a product's name or a member's local registry name
that denotes exactly one product, and the record must belong to that product.
A prefix that names another product, no product or two products (a product
name another member also uses as its local registry name, or a local name two
members share) leaves the element unmapped. Like any local `facet ui`
pairing, it resolves no opaque tokens. The content script receives each record's
product and the prefixes that name one, never the products' record lists or
the corpus. `facet ui --registry`, a single registry and declared
`registries` without a workspace keep the rules above.

Downloads include `.facetrc.yaml`, the selected registry's records and the files
the source scan reads. The extension selects those files before it downloads
anything, with the scan's own rules: the walk from each declared source root (or
the repository root without `sources`) through every `.facetignore`, `.gitignore`,
`.ignore` and `.gitmodules` it enters, as FACET Core reads them. It first downloads
the ignore files it meets. Ignored files count against neither limit and are
neither downloaded nor stored in the session cache; the records are always
downloaded. As in Core, a `.facetignore` above a declared source root does not
apply inside that root. Record images and videos (`record_media`) are not part of
the snapshot, and the extension reader does not show them.
Submodule contents are not downloaded. Selected submodules are omitted from the
source scan and listed in an expandable incomplete-scan notice. Records and
available source files still load; a registry stored solely in an unavailable
submodule remains unavailable. No additional repository access is requested. Source views requiring additional repositories are
also unsupported. Truncated trees, snapshots exceeding the configured file count (default 5,000; settings allow
100–100,000) or the configured download limit, and missing registries fail explicitly;
the message names the files, and on GitHub their bytes, in scope after `.facetignore`. Symlink targets are not followed.

The download limit (default 64 MiB; settings allow 16–256 MiB) bounds the bytes one
repository read downloads: the API responses and every file not already in the
session cache. A read also stops before downloading when the files in scope add up
to more than the limit. A repository archive is used only when the whole repository is
below the limit and the archive carries no more files outside the scope than in it
(by size on GitHub; by file count on GitLab, whose trees name no sizes). Its unpacked
contents stay within the limit, and only files in scope are kept from it. A read past the limit fails
with a message that names the setting. The upper bound follows from the browser: the
snapshot reaches the reader and the scanner as one JSON string, Chromium allows at most
about 512 Mi characters in a string, and a snapshot with a base comparison carries two
file sets. The extension hands the reader at most 384 MiB of snapshot text; a longer
snapshot fails with a message that names the download limit. A 256 MiB snapshot needs
about 1 GiB of scanner memory and takes about 20 seconds to scan.

The bundled Go scanner measures anchors and compares snapshots. With no
`facet-base`, drift is measured against the same pinned commit. No repository
script, dependency installation hook or executable is run. The worker is terminated
after scanning; editing and push-back are not implemented.

## Authorization and lifecycle

See [GitHub App setup and security boundaries](GITHUB-APP.md). Credentials and
local grants stay in trusted, memory-only extension session storage. They survive
page reloads and background suspension; browser exit, extension reload, expiry
or disconnect ends the connection. Refresh tokens are discarded. The runtime
receives repository files, never credentials.

The extension creates no runtime tab. The extension reader owns a worker and
terminates it on completion or navigation. Reader connections recover after
background suspension. Keepalive messages run only during an unfinished load;
completed readers reconnect on interaction.
On mobile, Atlas uses the available viewport and asks before returning to the
forge navigation by scrolling upward.

## Validation and limitations

`npm test --prefix browser` includes the same synthetic anchored snapshot scanned
natively and under WASM, including modified and deleted anchor evidence. The
frontend tests cover the injected transport, errors and retry behavior. CI builds
both extension manifests and the WASM scanner using the published dependency pins.

HTTP or URL-subpath GitLab instances, automatic token refresh, writes,
interactive editing, a hosted runtime and source views spanning several
repositories are not supported. The scanner loads only bundled execution code.
Repository downloads require the forge API.

Known issue: in Chromium 153 the extension's renderer can stop answering for
tens of seconds when the reader layer's frame loads the extension's reader. The
reader alone in a tab is not affected.

What the checks cover is described in [VERIFICATION.md](VERIFICATION.md).

## Snapshot download cache

Atlas caches verified Git blobs by repository, visibility and content hash. The
compressed cache holds up to 96 MiB and 100,000 entries. Cache Storage holds an
AES-GCM encrypted snapshot. Its random key lives in trusted extension session
storage and survives a background-worker restart. Starting a new browser session
discards the previous snapshot. Disconnecting or revoking access removes the
affected private entries. Cache settings show the current size and can clear it.

Every new load still checks repository access, the selected commit and its tree.
Unchanged blobs can be reused across commits. Public GitHub snapshots with more
than twelve missing files use a commit-pinned codeload archive without credentials.
Archive entries must match the tree's blob hash; missing or altered entries fall
back to individual pinned file requests. Archive failure also falls back to file
requests. Private GitHub retains individual authorized file downloads. GitLab can
batch public and private snapshots through its authorized archive API.
If cache storage is unavailable, Atlas can still download and scan the repository.

## FACET Inspect

The toolbar button opens FACET Inspect for the active tab. It pairs the tab's
origin (HTTPS, or `http://localhost` / `127.0.0.1` with any port) with a GitHub
or GitLab repository, registry and ref, or with the local `facet ui` that
serves the page. "Always on for this origin" asks the browser for access to
the origin's host and registers the overlay's content script there; without it
the overlay runs in the tab only while switched on. Browsers grant host access
per host, not per port: access for `http://localhost:7777` covers every port of
`localhost`. The extension itself checks the exact origin, port included,
before it pairs a page, delivers records or reads a local `facet ui`, so other
ports of the host get nothing without their own pairing.

FACET Inspect explains the interface: what the feature behind an element is
for and what happens when the reader uses it. It shows no tests, results or
coverage. A forge pairing reads the paired repository at the paired ref and
keeps one index per repository and ref for all tabs. A local `facet ui`
pairing reads the corpus and repository state from the page's own origin. The
content script receives only the index: the records' summaries, scenarios and
primary anchors. Disconnecting a GitHub or GitLab account, its expiry or a
revoked grant turns off every tab that shows records read with that account:
the page drops its index, the popover, pinned panel and reader layer close, and
nothing is read again until the overlay is switched on. Tabs paired with a
public repository read without the account, another GitLab instance or a local
`facet ui` stay as they are.

`facet ui` reports a random identifier in `/api/repo/state`, created once per
registry root (symbolic links resolved) and kept in the user's configuration
directory, in a folder with mode `0700` and a file with mode `0600`, outside
the repository. `facet ui --global` answers for every workspace it serves with
one identifier, so switching the workspace is not another service. It runs no
Git in global mode and reports no checkout state, so the overlay's index of a
global `facet ui` names no branch or commit. Pairing binds
the local pairing to the identifier of the `facet ui` that answers the first
read; other tabs of the origin are accepted when they read the same one. When a
later read reports another identifier, the overlay discards that data, turns
the tab off and the popup asks to pair the origin again; so does a local
pairing that carries no identifier. A `facet ui` that
reports no identifier (an older one, or one without a configuration directory)
is not used either, and the popup asks to update or restart it. This detects a
different service on the same port. It is not authentication: any local
process that can reach the running `facet ui`, or read the identifier file, can
present it.

A page whose records live in a private registry can carry an opaque token
instead of a readable reference: `data-facet-ref="fref_3q2-7w8kQYKJc9tUEdXv7A"`,
`fref_` and 128 random bits as canonical unpadded Base64url, exactly as FACET
Core checks it. The selected registry's records directory maps each token to a
readable reference in `surface-refs.json`
(`{"version": 1, "refs": {"<token>": "[registry:]feature#scenario,…"}}`).
Pair the page with that private GitHub or GitLab repository and grant the
connected account access to it. Only that read fetches the map, at the commit
it reads, as its own request of at most 4 MiB with `cache: "no-store"`, and
keeps it beside the index in the background's memory. It never enters the blob
cache; the scanner, the corpus, the Atlas reader and every registry's other
`surface-refs.json` never receive it. A read with an account sends every
request with `cache: "no-store"`, so the HTTP cache holds none of its files,
the map included. A GitLab read can fetch the repository archive, which then
contains the map like any other file; the archive lives only in memory during
the read. A read with a GitHub or GitLab account hands each response on as it arrives,
within 256 MiB, so a body past the read's own limit (the 4 MiB of the map, the
rest of the configured download limit) stops there instead of being read whole.
The page asks for the tokens it shows and gets back the reference of
each one the map holds, never the map, and then resolves it like a readable
reference.

The extension accepts exactly the map Core accepts: one object with the keys
`version` and `refs`, in lower case and each once; `version` the integer 1;
no byte order mark; in `refs` each token once and each target in Core's
grammar (three-segment feature id, scenario ids after `#`, each once, only
spaces or tabs around their commas, nothing trimmed) with no registry prefix
or the selected `.facetrc` registries key. A malformed or unknown token, a map that is not valid as a whole, a map
that cannot be read (an HTTP error, a timeout, more than 4 MiB, bytes that are
not UTF-8), a public repository or a read without the account leave the
element unmapped, counted as such in the paint legend; the records still load.
A question the background did not answer before its connection ended is asked
again on the next one, also when the page connected again before the browser
reported the old connection lost. The map goes with the private read: disconnecting the
account, its expiry or a revoked grant drops it like the corpus and turns the
tab off. A local `facet ui` pairing resolves no tokens, since `facet ui`
serves the corpus, which by design carries the token without its target; such
elements stay unmapped there.

A local read ends after 120 seconds or 48 MiB, and the overlay reports which
limit stopped it. The page hands the records to the extension in one message,
which Chromium refuses above 64 MiB; the lower read limit leaves room for the
rest of the message. Records the message still cannot carry are reported as a
failed read.

Hovering or focusing an element with `data-facet-ref` shows the record, its
summary and the scenarios the element names (every scenario for a reference
without one). `Alt+Shift+F` turns the overlay on or pins the panel under the
pointer, `Esc` releases it. The pinned panel shows the full steps, the
feature's other scenarios and one row with the record at a glance: lifecycle,
owner, answered knowledge questions, scenarios, files in code, marked elements,
related records, policies, assumptions, data entities, decisions, variants,
feature flags and tickets, each only when the record has it. A fact with a
section on Atlas's record page (knowledge, scenarios, rules, code, relations)
opens the record there in the reader layer. The background computes that row
from its corpus; the page never sees it. The panel and the reader layer act on
`Esc` and their shortcuts when the key is released, so their frame is still
there for the keyup. While one of them is open it messages the background every
20 seconds: Chromium stops an extension's background after 30 seconds without
an event, and the content script closes panel and layer when it loses its
background. A background that was stopped anyway continues the page's pairing
generation from session storage, so the page keeps its records and the paint
mode it asked for when it connects again. `Alt+Shift+P` paints
every marked element in one highlight and interactive elements without a
reference dotted, with a legend that counts and filters both. While the
overlay is on it adds one element to the page, a `<facet-inspect>` host at the
end of `<html>`, and removes it when the overlay turns off. Outlines and the
popover live in that host's closed shadow root, so the page can see that the
overlay is on but not what it shows; the pinned panel is an extension frame.
The overlay never changes the page's own markup or styles or cancels its
events. "Open in
Atlas" lays the extension's reader over the page, at the record with the
element's scenarios marked, below a bar with repository, ref and commit and a
way back (`Esc`). The toolbar button shows `ON`, `P` (paint) or `OFF` on a
paired tab and the FACET mark greyed while the overlay is off. When the browser
stops the background in between, the next shortcut or popup action injects the
content script again and the overlay follows without a reload; a new pairing or
turning the overlay off drops the previous index.

## Extension settings and release artifacts

The settings page holds Primer-based account settings for GitHub and GitLab, repository
search and bulk grants, local retention (15 min / 1 h / 4 h / 8 h), the snapshot
file limit and download limit, and session-cache inspection/clearing. New non-secret settings persist
across browser restarts; tokens and repository contents do not.

Atlas renders extension access/download/worker phases in its own boot screen and
then consumes the scanner's real progress. Local diagnostic details are available
after loading. No repository data or diagnostic telemetry is uploaded elsewhere.

After building, `npm run package --prefix browser` validates browser-specific
manifests and creates reproducible versioned Chrome and Firefox ZIPs. Chrome 120+
and Firefox 128+ are the declared minimums; what the checks cover is described in
[VERIFICATION.md](VERIFICATION.md). Extract the complete browser-specific folder.

See [TOKEN-STORAGE.md](TOKEN-STORAGE.md) for token lifetime and local storage.
