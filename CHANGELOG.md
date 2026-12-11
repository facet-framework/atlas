# Changelog

## 0.1.0-rc.11

Eleventh release candidate: the reader opens again from the release archives.

### Fixed

- The release archives include every file the reader loads; 0.1.0-rc.9 and 0.1.0-rc.10 opened to a blank page.

## 0.1.0-rc.10

Tenth release candidate: Atlas on FACET Core 0.1.0-rc.9.

- Atlas is built on FACET Core 0.1.0-rc.9.

## 0.1.0-rc.9

Ninth release candidate: Ask Atlas session folders, record media, a wiki with Book and Panes layouts and in-place editing, security update.

- In the full-screen Ask Atlas view, sessions can be sorted into folders. Make a folder with the folder button beside "New conversation" or with "New folder" in a session's menu, which files that session in it at once. Move a session with "Move to" in its menu or by dragging it onto a folder, and back with "Out of the folder" or by dragging it onto History. Folders fold shut, can be renamed, and keep their state after a reload; deleting a folder returns its sessions to History. The session search also matches folder names. "New conversations land here" in a folder's menu files every new conversation in that folder until the choice is cleared or the folder is deleted; the chosen folder is highlighted.
- Atlas keeps up to 16 conversations per workspace. Conversations in a folder are kept like pinned ones when older conversations in History are dropped. A pinned conversation filed in a folder is listed in its folder.
- The session search in the full-screen Ask Atlas view has a floating label: "Search sessions" stands in the field and moves up as a caption once the field has the focus or a value.
- `atlas.companion.delete_sessions: true` in `.facetrc.yaml` makes deleting an Ask Atlas conversation also delete its Claude Code session files on the host: `<session-id>.jsonl` and the `<session-id>/` directory in this repository's Claude Code project directory. Atlas deletes only sessions whose transcript shows the Atlas companion working in this repository, never follows a symbolic link, and does not delete a session while an answer in it is running. When Atlas keeps the files, the chat says so. A conversation deleted during its first answer has no session id yet, so its transcript stays. The setting is off by default.
- The record page shows a 16:9 preview of the record's media in its header. "n media" slides out a strip with all media. Scenarios sit in one column beside a stage that follows the scenario being read and shows its medium; hide the stage and bring it back with "Media" beside the scenario filters. A scenario with a medium carries a mark that opens the medium full screen.
- The full-screen media viewer shows the medium large and complete even in a low window, with the scenario, its steps and intent beside it and all media of the record below. The scenario and record names lead to the record. The address `/record/<id>/-/<scenario>` scrolls the scenario to the middle of the view, marks it and shows its medium on the stage. The head of a scenario card shows label and id across the full width, with the marks below.
- Rows in the records list state their number of videos and images, and the table has a sortable column for them while a record carries media.
- Under the card of a selected record, the product page shows a media card: the medium plays, the others appear as thumbnails and open the full-screen viewer.
- Contents › Media (`/contents/media`) is a gallery with a tree of domain, capability, record and scenario, a full-screen view to scroll through, and a case-insensitive search over ids and labels. The name and address of a medium open the record at its scenario.
- The setting "Mark windows with media" (off by default) shows the city windows of scenarios with an image or a video 30 % lighter; in the Towers view the storey of such a scenario is lighter. The lightness is raised in OKLCH with the hue kept, and where the lighter colour leaves sRGB at full saturation, only the saturation drops so that the lift stays visible.
- The wiki plugin shows wiki pages in two layouts, Book and Panes, chosen in the wiki bar ("Layout") or in the wiki settings. Book sets the article in large type, with records, terms and links in the margin beside the sentence that names them and a fixed table of contents of the current page on the left. In Panes, a link opens its target page as a column beside the current one and a record opens as a column of its own; older columns fold into spines and the table of contents follows the scroll. Switching keeps the page and the reading position.
- A wiki page can be edited in place with a block editor that loads when the editor opens. Each block is drawn where and at the size of the reading view, so "Edit" does not move the page. Saving writes only the body and keeps the front matter byte for byte. Unchanged blocks are written back byte for byte, so a one-word change is one line in the commit, and CRLF, LF and mixed line endings stay as they are. Content the editor cannot carry without loss, such as images, HTML, footnotes, reference links, aligned tables, links with a title, strikethrough, task items and thematic breaks, stays a raw block that is edited in the Markdown view. A save that would drop a link, an image or an embed the reader did not delete writes nothing and says what would be lost. "Save" is unavailable without a change and says why. "New page" uses the same editor. A "Link" button picks a page, record, scenario or term, and the slash group "Atlas", `[[` and `@` insert links.
- "Ask" on a wiki page opens the Atlas chat with the page as a chip, and "Ask about this" quotes a passage. Wiki search is an icon button (Cmd+K, `/`) and weights title, path and tags before the excerpt. Long page lists are limited and unfold with "All n"; the directory and the bar jump to a page by keyboard. A numbered list directly after bullet points, or the reverse, is a list of its own, as in CommonMark.
### Security

- Release binaries are built with Go 1.27.5, which fixes GO-2026-7052 and GO-2026-7051 in `net/http` and its HTTP/2 code, GO-2026-7049 in `net/http`, and GO-2026-7038 in `encoding/json`, and all earlier standard library advisories.

## 0.1.0-rc.8

Eighth release candidate: Atlas behind a reverse proxy, Terra and Sol in Ask Atlas, browser extension settings.

- `atlas.trusted_origins` in `.facetrc.yaml` and the repeatable `--trusted-origin` flag name exact origins, such as `https://atlas.vpn.example.com`, under which a reverse proxy publishes Atlas. A request whose `Host` names such an origin reaches the reader on any listener. That origin counts as the reader's own in the `Origin` and `Referer` checks when the `Host` names it or is one Atlas accepts on its own, such as the upstream address nginx sends by default. Event streams carry `X-Accel-Buffering: no`. Entries with user info, a path, a query, a fragment or a wildcard stop `facet ui`. `X-Forwarded-*` and `Forwarded` are ignored, and `facet ui --global` refuses the flag. Atlas prints each trusted origin and a warning when it starts.
- `GET` and `HEAD /healthz` answer `200` with `ok` for any `Host` and `Origin`, for proxies, load balancers and container orchestrators. The answer names nothing about the repository or the configuration.
- With the Codex CLI installed and signed in, Ask offers the models Terra and Sol beside Luna. A question asked with any of them runs as a Codex turn with that model; Claude Code is not started for it.
- Tables in Ask Atlas answers have square corners and one outline around header and body, and their header cells are inset like the body cells.
- Under an Ask Atlas answer, "Copy turn" copies the question, the answer and its jump targets as Markdown.
- The browser extension's settings page lists the granted GitHub repositories and GitLab projects and shows the saved limits.
- The extension's download limit per snapshot is a setting from 16 to 256 MiB (default 64 MiB) and applies the next time a repository loads. A repository past the limit fails with a message that names the setting and its maximum. The reader receives up to 384 MiB of snapshot text, also with a base comparison; a longer snapshot fails with a message that names the setting. Saved settings keep their values.
- The browser extension applies `.facetignore`, `.gitignore`, `.ignore` and `.gitmodules` on GitHub and GitLab before it downloads a snapshot, with the same rules as the source scan. Ignored files, such as images, count against neither the file limit nor the download limit and are neither downloaded nor kept in the session cache. A repository past a limit fails with a message that names the files, and on GitHub their size, in scope after `.facetignore`. The repository archive is used only when it carries no more content outside the scope than in it.

## 0.1.0-rc.7

Seventh release candidate: the FACET design system, scenario source review, a global workspace catalogue, a product city with towers, and decision tables and processes you can read, link and render.

- Atlas uses the FACET design system. Settings › Appearance offers System, Dark and Light in the FACET palette, and a saved Paper choice opens as FACET in the same mode. IBM Plex Sans and IBM Plex Mono ship with Atlas. IDs, paths and commit hashes are set in monospace, dates and sentences in the regular font.
- Plugin themes set the colour, line and shadow roles of the design system (`--t-bg-*`, `--t-fg-*`, `--t-border-*`, `--t-intent-*`, `--t-series-*`, `--t-shadow-*` and others). Atlas also reads the alias `--t-*` names, such as `--t-warn`, as their role and warns on the console.
- The product city has one building per capability, one storey per record and one window per scenario at every zoom level. It opens as the flat plan with names beside the blocks and turns into perspective as you zoom in; the mouse wheel and pinch zoom towards the pointer. Storeys are grey and windows carry the state of their scenario, test coverage runs from orange at 0 % to green at 100 %, and at Areas each building takes the median colour of its storeys. Without WebGL the City view is disabled and the product page shows the treemap.
- The Towers view shows one tower per record and one storey per scenario, with the record name at the foot of its tower. At Records, a click on a storey selects that scenario and shows its scenario card beside the city. "Wiring" draws a cable under the street between capabilities whose records depend on each other.
- The product page has a width switch (Standard, Wide, Max) and two more views: Dependencies, a matrix of which teams or domains depend on which, and Reach, which plots how many features depend on a feature against its test files per scenario. Contents › Code › Files opens a page per source file with the features anchored in it, the test files that would raise the alarm, and the features that depend on it indirectly.
- Review where a scenario's statement comes from. The source icon on a scenario card confirms it as the owner or withdraws a staged change, a second filter shows scenarios by source, and "Start review" opens a review bar with scope, progress, stale entries and a jump to the next unconfirmed scenario. Staged changes are kept outside the repository and survive a restart. `facet review status`, `patch` and `apply` list them, write them as a patch, or commit them on a new branch without pushing.
- Scenarios confirmed by the owner, and records whose scenarios are all confirmed, carry a check mark in the records lens, lists, tables, mosaics, the record page and the towers of the city.
- MCP clients can read registry content and stage scenario sources. MCP is off until `FACET_ATLAS_MCP_READ_TOKEN` or `FACET_ATLAS_MCP_WRITE_TOKEN` is set, listens on its own loopback port (`--mcp-port`) and requires the token as a bearer token. MCP can stage `code-review` or remove a source; confirming as owner happens in the reader only.
- A record can be split into `<id>.yaml` and extension files `<id>.<suffix>.yaml` beside it, with the suffixes declared under `extensions` in `.facetrc.yaml`. Atlas reads them as one record, and the YAML view names the extension files. An extension file with an undeclared suffix or without its record is reported, as is a field the configuration does not assign to the extension. Defects come from the record or its extension; `defects.excluded` removes commits from the count. When no record keeps a defects register, Contents › Fixed and the fix history show "not measured" instead of 0.
- A record and each of its scenarios can show an image or a video (PNG, JPEG, GIF, WebP, MP4, WebM) from the directory set in `record_media.directory`. The preview steps through the scenarios next to their steps.
- `facet ui --global` opens a catalogue of local FACET workspaces from any directory. In Settings › Workspaces, add absolute directory patterns, check what they match and choose a default. Switch workspaces in the title bar or by asking Atlas, without reloading the reader. A load limit in MiB stops a workspace that is too large.
- Ask Atlas opens the page you ask for, such as "Show me records with missing tests" or a record's YAML, also for misspelled record topics. Records has a Missing tests filter. Each answer shows how long it took, for example "1m 20s", and each new text block of an answer starts a new paragraph.
- With the Codex CLI installed and signed in, Ask offers the model Luna, which opens the matching Atlas page for a question.
- Relationships declared on one side appear on both: a feature shows the policies that govern it, an assumption lists the records that use it under "Used by", and dependencies show in both directions.
- The reader calls a record's Given/When/Then entries scenarios throughout. The Scenarios page accepts several state and domain filters at once. The Overview lists recent changes once as a table, and Registry comparison shows the typical ranges it compares against. The glossary keeps its scroll position when a term opens.
- The browser extension in `browser/` embeds Atlas into GitHub and GitLab repository pages; private repositories use the FACET GitHub App or a GitLab OAuth application. Its FACET Inspect overlay pairs a page with a repository or a local `facet ui` and explains, for an element with `data-facet-ref`, which feature it belongs to, what it is for and what happens when you use it. It resolves opaque references from a private registry and product prefixes in a combined workspace. Atlas itself marks only scenarios that a test claims with `proves`.
- The DMN page reads decision models from Camunda Modeler and dmn-js in DMN 1.2 to 1.5 and checks each decision on its own, even when the model contains notes, diagram layout or neighbouring literal expressions. Every finding names its code, element and line. Decision tables, literal expressions, business knowledge models, decision services and notes all show their content. `dmn.directory` in `.facetrc.yaml` sets where models live; the default is `rules`.
- Records link process steps with `contract.processes`. A step shows the records that describe it, a record shows its processes with the highlighted step, and a business rule task links to the DMN decision it calls. Addresses of the form `<file>/-/<element>` open a process step or a decision directly. `maintained_by: modeler | registry` with `tool` and `url` per model directory says who keeps the models. BPMN files encoded as ISO-8859-1 or windows-1252 keep their accents.
- `facet models render` writes DMN decision tables and BPMN diagrams as standalone SVGs to `docs/models/rendered/`, byte for byte the same for the same input; `--check` reports stale, missing and orphaned files and exits with 1. `facet lint` checks that model references resolve, that `completeness: claimed` is backed by an analysis without gaps or conflicts, and that a change to a registry-kept model keeps the layout and extensions of every remaining element.
- The DMN plugin is licensed under AGPL-3.0-only, like the rest of Atlas. NOTICE states that the FACET logo, including the favicon, and the FACET name are not covered by any license in the repository.
- `facet ui --host` overrides `atlas.host` from `.facetrc.yaml`, as `--port` overrides `atlas.port`. When Atlas listens on an address other machines can reach, it prints a warning naming the address and what any client reaching it can do.
- A record or scenario that declares a `label` is shown by its label in place of its id: the record page and its path, the records lens, list, table and focus map, the command palette, the product city and its towers, the product, capability and overview pages, the coverage views, contents lists, the review bar and wiki links. The record page and each scenario card keep the id beneath the label, Copy id copies the id, and links, addresses and `proves` still use the id. Search in Records and the command palette also finds a record by the words of its label. Without a label, Atlas shows the id.
- Reach counts only features whose domain is in the taxonomy. The Dependencies matrix orders its domains by domain id. The review bar starts at the first entry in reading order and wraps to it after the last.
- When a scan has no git baseline to compare against, the record page, the area, capability and product pages, Contents and the Overview say that drift was not measured instead of showing no drift or 0.
- The first crumb of a wiki page names the wiki in the reader's language. Example tables whose rows are written as YAML block sequences read like rows written in flow style.
- `records`, `schema` and `sources` in `.facetrc.yaml` must stay inside the repository, and a workspace that declares them outside fails to open with a message naming the path. A record or extension file is read only as a regular file inside the repository of at most 1 MiB; an extension file linked out of the repository stops loading with an error that names it.
- Search in the record index sends the key named by `embedding.api_key_env` only to an origin you trust in `FACET_RAG_TRUSTED_ORIGINS` or `<config dir>/facet/embedding-origins.json`. When the endpoint refuses a query without its key, Atlas says how to trust the endpoint.
- Atlas is built with FACET Core 0.1.0-rc.8.

## 0.1.0-rc.6

- Run `facet ui` from a workspace with member checkouts declared in `.facetrc.yaml` to search their records together in Atlas. Record details link to source code in the member checkout.
- Use `--registry <product>` to open a single workspace member.
- Atlas is built with FACET Core 0.1.0-rc.6.

## 0.1.0-rc.5

Fifth release candidate: bug fixes and deviations in the product city.

- On desktop, the selected feature opens in a side column alongside the city, timeline, and district strip.
- Choose whether storeys show test coverage, bug fixes, or deviations. The city and treemap use the chosen colors, with legends for bug fixes and deviations. On desktop, these views rank affected features when nothing is selected.
- Bug fix counts use the same fix history as Contents → Fixed and count a commit that fixes several features only once in the total. Move the timeline back to see only fixes recorded by the selected date.
- Atlas is built with FACET Core 0.1.0-rc.5.

## 0.1.0-rc.4

Fourth release candidate: signed release manifests.

- Every release publishes `release-manifest.json.sig`, an Ed25519 signature over the exact bytes of `release-manifest.json`. FACET Core verifies it with an embedded public key before it installs a newer Atlas.
- Each platform entry of `release-manifest.json` states the archive size in bytes.
- Atlas is built with FACET Core 0.1.0-rc.4.

## 0.1.0-rc.3

Third release candidate: readable Scenario Outlines and a product city you can tune.

- A Scenario Outline fills its steps with the values of its first example. Back and forward buttons step through every example of every Examples block, a table of all examples opens below the steps, and choosing a row shows that example. This works on the record page and in the records lens.
- A value of an example column that no step uses is shown beside the example.
- The head of the Knowledge slot matrix stays docked under the view bar while the matrix scrolls.
- Settings › Appearance sets the least height of the product city and how it draws names: a tag at the foundation, a pin on the roof, or map lettering without a box.
- "Names only on hover" hides the names of the city, the plan and the treemap until the pointer rests on a place. It is available in the settings and beside the view switch on the product page.

## 0.1.0-rc.2

Second release candidate: a clearer product city and shared interface components.

- The product city labels each building with a name that hangs from the foundation and moves with the city. A name is hidden where it would overlap another name, the controls or the edge of the view, and more names appear as you zoom in. The selected area and the selected building are always labeled.
- A Full screen button opens the city in full screen; Escape leaves it.
- Charts, timeline, coverage ring and the header bar with history navigation, tab bar and more menu come from the shared FACET UI components (`@facet-tools/ui` 0.1.0-rc.3).
- Plugins can override all four chart series colors through their themes.

## 0.1.0-rc.1

First release candidate: product city, drift and evidence per record, role views, Companion, wiki, plugins with bundled ADR, BPMN and DMN readers, themes and language packs.
