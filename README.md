<p align="center"><img src="docs/assets/atlas.svg" width="96" alt="FACET Atlas"></p>

# FACET Atlas

Atlas makes visible what coding agents build and visualizes what FACET makes measurable.

- **See the whole product.** Domains, capabilities and features as a city you can walk through, with what each part depends on.
- **Know whether the code keeps its promises.** Drift, test evidence and source anchors for every record. What is not measured is shown as unmeasured.
- **Find the next piece of work.** Views for developers, reviewers, authors, leadership and newcomers.
- **Ask and get sources.** The Companion answers questions about the repository and names the files each answer comes from.
- **Make it yours.** Plugins, themes and language packs, without changing Atlas. Bundled plugins read ADR, BPMN, DMN and wiki content.

Download your archive and `checksums.txt` from the
[latest release](https://github.com/facet-framework/atlas/releases/latest).
Choose `linux`, `darwin` (macOS) or `windows`, and `amd64` (x64) or `arm64`.
Windows archives use `.zip`; the others use `.tar.gz`. Keep the executables
from the archive together.

For example, on Linux x64:

```sh
archive=facet-atlas_0.1.0-rc.11_linux_amd64.tar.gz
grep "  $archive\$" checksums.txt | sha256sum --check
gh attestation verify "$archive" --repo facet-framework/atlas
tar -xzf "$archive"
./facet --root /path/to/project ui
```

On macOS use `shasum -a 256 --check` for the checksum. In the extraction
directory, remove the browser quarantine attribute from all four executables
with `xattr -dr com.apple.quarantine .` once.

On Windows, compare `(Get-FileHash .\facet-atlas_0.1.0-rc.11_windows_amd64.zip -Algorithm SHA256).Hash`
with its entry in `checksums.txt`, run `gh attestation verify` on that archive,
extract it with `Expand-Archive`, then run `.\facet.exe --root C:\path\to\project ui`.

Open the address printed by the command. Stop it with Ctrl-C.

Run `facet ui` from a workspace root with `workspace` members in `.facetrc.yaml`
to search all member registries together. Use `--registry <product>` to open
one workspace member.

### Export model diagrams

Run `facet models render` from the project to export DMN decision tables and BPMN
diagrams as SVG. The command reads `dmn.directory` and `bpmn.directory` from
`.facetrc.yaml` (defaults `rules` and `docs/bpmn`). Set `maintained_by: registry`
in each model section you want to export into the repository.

The default destination is `docs/models/rendered/`. A source such as
`rules/pricing.dmn` produces `docs/models/rendered/rules/pricing/<decision-id>.svg`.
BPMN uses the diagram ID in the same layout and assigns anonymous diagrams
a stable name based on their order in the model. The generated `manifest.json`
records the renderer versions and the SHA-256 of the source for each SVG.
Keep the manifest with the SVGs so later exports can identify and remove
outputs whose source or element was removed.

Use `facet models render --out /path/to/exports` to choose a different
destination. Modeler maintenance is the default and requires an output directory
outside the repository. Run `facet models render --check` in CI to report missing,
stale, or orphaned files without changing the export. Pass the same `--out` to
check a custom destination.

## Ask Atlas models

Ask Atlas answers with a signed-in Claude Code (Default, Haiku, Sonnet, Opus)
or a signed-in Codex CLI. With Codex, the model picker offers Luna,
Terra and Sol (the model catalogue is `backend/internal/aimodels/models.yaml`); each runs a
Codex turn that answers and can open the matching Atlas page. When Claude Code
is signed out, Ask offers only these models and preselects Luna. Your Codex
account needs access to the model you choose.

### Deleting session files with a conversation

Claude Code keeps every Ask Atlas conversation as a session on the host, under
`~/.claude/projects/<project>/` (or `$CLAUDE_CONFIG_DIR/projects/<project>/`).
Deleting a conversation in Atlas removes it from the browser only. To delete
the session files too, set the following in the project’s `.facetrc.yaml`.

```yaml
atlas:
  companion:
    delete_sessions: true
```

Atlas then deletes `<session-id>.jsonl` and the `<session-id>/` directory
beside it from this repository’s Claude Code project directory when you delete
the conversation. It deletes only a session whose transcript shows the Atlas
companion working in this repository, never follows a symbolic link, and
waits up to 5 seconds for a running answer in that session to end; if the
answer is still running then, the deletion is refused and the files are kept. Codex turns keep no
session on the host. The setting is off by default; a value other than `true` or
`false` stops `facet ui`. `facet ui --global` ignores it. When Atlas keeps the
files, the chat says so and the conversation is still deleted. A conversation
deleted during its first answer has no session id yet, so its transcript stays
on the host.

## Listening address

`facet ui` listens on `127.0.0.1:7317` by default. To make it reachable on
all IPv4 interfaces, set the following in the project’s `.facetrc.yaml`.

```yaml
atlas:
  host: "0.0.0.0"
  port: 8080
```

From another machine, open `http://<server-ip>:8080/`. Use this setting on
trusted networks where clients may access the repository through Atlas.
`--host` and `--port` override `atlas.host` and `atlas.port`; run
`facet ui --host 127.0.0.1` in a repository you do not trust. If the port is
occupied, Atlas prints the system-assigned port it is using.

The reader needs no token on a network address, so every client that reaches
it can read the records and source, stage review changes, change the directory
settings, call plugins and start companion runs with the account signed in on
the host. Atlas prints a warning whenever it listens on a non-loopback address.
`facet ui --global` reads no project configuration and stays on `127.0.0.1`,
and the Review MCP listener stays on loopback whatever `atlas.host` says.

### Behind a reverse proxy

When a TLS-terminating reverse proxy, for example in a VPN, publishes Atlas
under its own HTTPS address, name that exact origin in `.facetrc.yaml`.

```yaml
atlas:
  host: "127.0.0.1"
  trusted_origins:
    - "https://atlas.vpn.example.com"
```

Atlas then treats `https://atlas.vpn.example.com` as its own origin in the
`Origin` and `Referer` checks, whatever address it listens on. A request that
presents the trusted origin must carry a `Host` that is either the origin's
host, with no port or the origin's port, or a host Atlas accepts on its own: a
loopback name, `atlas.host` or the listener's IP. Any other `Host`, a foreign
`Origin` and the `http` variant of an `https` origin are refused. Each entry is
an exact `http` or `https` origin with an optional port and no user info, path,
query, fragment or wildcard; write an internationalised name in its punycode
form. An invalid entry stops `facet ui`. Atlas ignores `X-Forwarded-*` and
`Forwarded`. Repeat `--trusted-origin` to replace the list for one run;
`facet ui --global` refuses it. Atlas prints each trusted origin and a warning
when it starts: anyone who reaches the proxy can do everything a client on a
network address can. Restrict access at the proxy.

The examples run inside the container next to `facet ui`, behind an outer proxy
that terminates TLS for `atlas.vpn.example.com` and routes to port 8080 of the
container. With nginx, the default `Host` (the upstream address) works, and so
does `proxy_set_header Host $host;`.

```nginx
server {
    listen 8080;
    location / {
        proxy_pass http://127.0.0.1:7317;
        # Companion answers can be silent for minutes.
        proxy_read_timeout 1h;
    }
}
```

With Traefik, the default `passHostHeader` forwards the original `Host`.

```yaml
http:
  routers:
    atlas:
      entryPoints: [web] # the entry point on :8080
      rule: PathPrefix(`/`)
      service: atlas
  services:
    atlas:
      loadBalancer:
        servers:
          - url: http://127.0.0.1:7317
```

Atlas uses server-sent events, not WebSockets, and sends
`X-Accel-Buffering: no` on them, so neither proxy needs further settings.

`GET /healthz` and `HEAD /healthz` answer `200` with `ok` for any `Host` and
`Origin`, so proxies, load balancers and container orchestrators can probe the
reader by IP or an internal name. The answer reveals nothing about the
repository or the configuration, and every other path keeps the checks.

[Documentation](https://facet-framework.com) · [Support](SUPPORT.md) ·
[Security](SECURITY.md) · [AGPL-3.0-only](LICENSE)

## Local project workspaces

Run `facet ui --global` from any directory. In **Workspaces**, enter one absolute
directory or last-segment glob at a time, such as `/workspace/apps/*`. Atlas checks each pattern
as you add it and lists the matching workspaces for the default selection. Choose
a default and save. The
discovery pass reads only `.facetrc.yaml`. Atlas opens a registry when you
select its workspace.

A discovered configuration's explicit `workspace:` members are included in
that workspace tree. Each member directory must also match a search pattern.
Switch trees in the title bar or enter **Show me project Atlas** in Atlas AI.
Atlas keeps the records, sources and conversation for the selected workspace.

Atlas opens records, source excerpts and the local search index under the
approved directory. Git-derived metadata and native plugin routes are available in the
regular repository reader. Resave the workspace settings to adopt changes to
the registry configuration.

## Browser integration

The [browser extension](browser/README.md) embeds Atlas into GitHub
and GitLab repository pages. Its bundled WASM worker scans a commit-pinned
snapshot locally in the browser without a separate runtime tab. GitHub App authorization enables explicitly
granted private GitHub repositories.

## Review scenario sources

A scenario's optional `source` field says where its statement came from:
`code-review` for a statement derived from static code inspection, `owner` for
one the feature's owner stated or confirmed, and no field when nobody recorded
it. Atlas reads the registry and never writes into it. Source changes made in
the reader or through MCP are staged in a working directory for the project
instead:

```text
${XDG_STATE_HOME:-~/.local/state}/facet/atlas/<project>-<hash>/review.json
```

`<project>` is the base name of the project root and `<hash>` the first 12 hex
digits of the SHA-256 of its absolute path. `facet ui` and `facet review status`
print the full path. The file survives an Atlas restart. Each entry names the
record, its path, the scenario, the source it had (`from`), the source it gets
(`to`: `owner`, `code-review`, or `none` to remove the field), the SHA-256 of the
record bytes it was staged against, when it was staged and whether the `reader`
or `mcp` staged it. Setting a scenario back to the source its record declares
drops the entry. An entry whose record changed since it was staged is stale.

Publish the staged changes as a branch:

| Command                                       | Effect                                                                                                                                                                                                                                         |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `facet review status [--json]`                | List the staged changes by record and mark stale ones.                                                                                                                                                                                         |
| `facet review patch [-o file]`                | Write a Git diff that inserts, replaces or removes exactly each scenario's `source:` line. Comments, ordering, quoting and indentation stay as they are.                                                                                       |
| `facet review apply [--branch name] [--keep]` | Create a branch from `HEAD` (default `review/scenario-sources-<yyyymmdd-hhmm>`), apply the patch and commit it. Records with uncommitted changes are refused. Nothing is pushed. The applied entries leave the state unless `--keep` is given. |

`patch` and `apply` skip stale entries with a warning and fail when every entry
was skipped. Each line of the commit message says whether the reader or MCP
staged the change. `apply` leaves the checkout on the new branch, so a running
reader now shows that branch. If the commit fails, for example in a hook,
`apply` restores the records, returns to the previous branch or detached commit,
deletes the new branch and keeps the staged entries; other changes in the work
tree and the index stay as they were. Push the branch and open a pull request as for any other change; the
review of that change is what attributes an `owner` source. The project's
vendored `facet.schema.json` must know the scenario `source` field for
`facet lint` to accept the result.

### Reader API

The reader's server needs no token and refuses writes from a foreign `Origin`.
On a network address or a trusted origin, a request without `Origin` and Fetch
Metadata also needs a same-origin `Referer`. The reader may stage `owner`, except on a scenario that declares a
`deviation`, where Core's schema forbids it.

| Route                        | Body                       | Effect                                                                                                                                    |
| ---------------------------- | -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/review`            |                            | The state file path, every entry with `stale`, and the review session. Answers `304` to a matching `If-None-Match`.                       |
| `POST /api/review/source`    | `{"id", "scenario", "to"}` | Stage a source change.                                                                                                                    |
| `DELETE /api/review/source`  | `{"id", "scenario"}`       | Drop a staged change.                                                                                                                     |
| `POST /api/review/session`   | `{"scope"}`                | Start a review session over a domain, capability or feature ID, or the whole registry for an empty scope. It replaces an earlier session. |
| `DELETE /api/review/session` |                            | End the session and keep the staged changes.                                                                                              |

### MCP

Set one or both MCP environment variables before starting Atlas with
`facet ui`.

| Environment variable          | Access                                                   |
| ----------------------------- | -------------------------------------------------------- |
| `FACET_ATLAS_MCP_READ_TOKEN`  | Read registry content and list staged changes.           |
| `FACET_ATLAS_MCP_WRITE_TOKEN` | Read registry content and stage or clear source changes. |

Generate a separate random value for each token, for example with
`openssl rand -hex 32`. MCP is disabled when neither token is set. Use the
**Review MCP** URL printed by Atlas in your Streamable HTTP client and set
`Authorization: Bearer <token>`. Use `--mcp-port` to request a fixed port.
Atlas uses a dedicated loopback listener for MCP. For another machine, forward
only that listener through an authenticated, encrypted tunnel. MCP writes to the
same state file as the reader.

| Tool                   | Purpose                                                                                                                                                         |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `atlas_list`           | List `domains`, `capabilities` or `glossary`. Set `domain` to narrow capabilities.                                                                              |
| `atlas_search_records` | Search record contents and IDs. Accepts optional domain and capability filters, offset and limit.                                                               |
| `atlas_get_record`     | Read a record by ID, including its path.                                                                                                                        |
| `atlas_get_scenarios`  | Read a record's scenarios with outline parameters, examples and matched glossary definitions.                                                                   |
| `atlas_review`         | `list` the staged changes and the session; `set_source` with `id`, `scenario` and `to`; `clear` one scenario, or every change MCP staged when no `id` is given. |

MCP may set `to` to `code-review` or `none` only. It may not set `owner`: owner
confirmation happens in the reader only. MCP also cannot change or clear an
entry the reader staged, or change a scenario whose record already declares
`source: owner`. This is a rule of the MCP protocol surface, not a security
boundary: a local process with shell access can edit the state file or the
records directly. Atlas refuses a state directory or file that is a symbolic
link or belongs to another user, and locks the state file while it changes it. For example:

```json
{
  "action": "set_source",
  "id": "tasks/create/quick-add",
  "scenario": "from-list",
  "to": "code-review"
}
```
