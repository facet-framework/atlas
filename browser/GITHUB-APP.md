# FACET Atlas GitHub App

The extension signs in to GitHub through the public GitHub App `facet-atlas` and refuses login until it can verify the app as described below.

## The app

The extension accepts only an app with these settings:

| Setting | Value |
| --- | --- |
| Owner | `facet-framework` (organization ID `318756409`) |
| Name / resulting slug | `FACET Atlas` / `facet-atlas` |
| Homepage | `https://github.com/facet-framework` |
| Device Flow | Enabled |
| User access token expiration | Enabled |
| Repository Contents | Read-only |
| Repository Metadata | Read-only (required by GitHub) |
| All other repository, account and organization permissions | No access |
| Webhooks | Disabled |
| Request user authorization during installation | Disabled; sign-in is initiated explicitly in the extension |
| Callback URL | Not used by Device Flow |
| Where can this app be installed? | Any account, so external repository owners can install it |

The extension obtains the public Client ID from `GET /apps/facet-atlas`, verifies the owner ID, login, slug and exact read permission set before starting authorization, and rejects a non-expiring token. No client secret, private key or manually copied access token is needed. Do not generate a private key for this integration.

## Connect a repository

1. Install the app from `https://github.com/apps/facet-atlas/installations/new` on the repository's owning account. Choose the intended repositories, or **All repositories** if the installation should cover them all.
2. Open the FACET browser extension's toolbar action or its settings. Select **Connect with GitHub**.
3. Enter the displayed code at `https://github.com/login/device`. Confirm **FACET Atlas** owned by **facet-framework** and the expected read permissions.
4. In the extension, refresh the repository list and select **Grant** for an intended repository or **Grant all available repositories**.
5. Reload its GitHub page and open Atlas. Public repositories work without these steps. An inaccessible repository displays the installation and sign-in actions before any runtime is started.

An organization may require its own installation approval or an active SSO session. GitHub user access tokens have only the intersection of the app's and the user's access.

## Credential lifetime and disconnect

The short-lived user access token and repository grants are retained in `storage.session`, the browser-managed, memory-only extension session area. Trusted-context access is explicitly requested where the API is available; content scripts cannot read it. Background-worker suspension and repository reload preserve the connection. Browser exit, extension reload/disable, expiry or disconnect require a new sign-in. No credentials are written to disk-backed local/sync storage, URLs, repository files, the runtime filesystem or page messages. Refresh tokens are discarded. Trusted extension pages share the extension security boundary; this is not isolation from malicious extension code.

**Disconnect** clears the local credential and grants, purges private stored corpora and closes their owned runtime/reader. An expiry alarm also wakes a suspended worker to perform cleanup. This is local disconnection, not server-side revocation. For server-side revocation use **Revoke permission at GitHub** in the extension settings or GitHub's authorized GitHub Apps settings. Removing the installation revokes repository access for the app as well.

## Security boundaries and remaining trust

- Only the top-level, extension-owned account page may begin/poll authorization, list installations, grant repositories or disconnect. GitHub pages, embedded readers and the runtime cannot invoke those operations.
- Authenticated downloads are GET-only to a fixed allowlist under `api.github.com/repos/<approved-owner>/<approved-repo>`. Raw file URLs are converted to the GitHub Contents API before attaching a token. Cookies, HTTP cache and redirects are disabled for authenticated requests.
- The runtime can request only the snapshot attached to its own source tab and session. It cannot supply a URL, repository override or headers. Snapshot chunks are bounded; cancellation prevents late transfer of private data.
- Authentication expiry, HTTP 401 and disconnect discard credentials. Expiry/disconnect and worker initialization without a valid restored credential remove private reader sessions. Already observed data cannot be made unread, and browser memory is not guaranteed to be physically zeroed by JavaScript garbage collection.
- The bundled extension and scanner remain trusted execution components. They process private repository files; the credential stays inside trusted extension contexts. This does not protect a compromised browser, operating system or malicious extension update.
- The repository's programs, installation hooks and binaries are never executed. The bundled Go scanner reads repository data.
- The local session grant restricts this extension's use of a token; it does not narrow the token's provider-side scope. Select only the needed repositories at app installation to limit the token at GitHub too.
- No independent security audit has been done.

## Sources

- [Memory-only extension session storage](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/storage/session)
- [GitHub App user tokens and Device Flow](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app)
- [App registration parameters](https://docs.github.com/en/apps/sharing-github-apps/registering-a-github-app-using-url-parameters)
- [Public app metadata](https://docs.github.com/en/rest/apps/apps#get-an-app)
- [Expiring user tokens](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/refreshing-user-access-tokens)

## Local retention and grant controls

Settings allow 15 minutes, 1 hour, 4 hours or 8 hours. The actual deadline is always
bounded by GitHub's token expiry. Shortening the setting applies to the current
session; increasing it takes effect only with another login. Individual grants can
be removed. Removing one grant purges GitHub private reader state and cached blobs
while retaining the account and remaining grants; those readers can be opened again.
GitLab state belongs to a separate provider/instance boundary.

Pending device login is resumed using background alarms even if settings closes.
Denied and expired device flows are cleared from session storage. Returning to
settings refreshes the repository list after changes to the GitHub installation.
The bulk action freshly enumerates provider-visible repositories; it does not
implicitly approve future repositories or change the GitHub App installation.

Token lifetime and local storage are described in [TOKEN-STORAGE.md](TOKEN-STORAGE.md).
