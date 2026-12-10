# GitLab browser integration

The native extension supports public GitLab.com repositories and explicitly added
HTTPS self-hosted GitLab instances, including private projects and nested groups.
The browser must be able to reach the instance with a trusted TLS certificate.
HTTP origins and installations below a URL subpath are rejected. Custom HTTPS ports
are bound in API and token checks; browser host permissions themselves cover that
hostname across ports because WebExtension match patterns do not encode ports.

## Configure an instance

1. Load the Chrome or Firefox extension and open its settings → GitLab instances.
2. Copy the displayed Redirect URI. Chrome and Firefox have different redirects.
3. On the GitLab instance, create an OAuth application (user-owned or administered
   centrally). Disable **Confidential**, enable only **read_api**, and register the
   displayed Redirect URI. Register both browser redirect URIs if the instance's
   application form accepts multiple lines; otherwise use separate application IDs.
4. Enter the HTTPS origin, such as `https://gitlab.example.com`, and Application ID.
   Select **Add instance** and allow that site's browser permission.
5. Select **Connect with GitLab**, authenticate on that instance, and consent.
6. Search and grant individual projects, or grant all currently available projects.
7. Reload the GitLab project page. Select Atlas or use `#facet-atlas/records`.

The extension requests a public-client authorization code with S256 PKCE, checks
the exact redirect URI and random state, and exchanges the code only at that
instance's `/oauth/token`. A client secret is neither requested nor stored.
The token response must be expiring Bearer with exactly `read_api`. Refresh tokens
are discarded. If an instance requires a confidential client, this setup must be
changed by its administrator; do not paste a client secret into the extension.

The project list is paginated over membership-visible projects. GitLab API access
still determines whether repository contents are readable. Local grants cannot
supply access that the account or instance denies. An interrupted OAuth popup may
require restarting login; saved successful sessions survive background suspension.

## Feature parity

| Capability | GitHub | GitLab.com / self-hosted HTTPS |
| --- | --- | --- |
| Public records and source scan | Yes | Yes; self-hosted origin added explicitly |
| Private login | Official FACET GitHub App device flow | Per-instance public OAuth application, PKCE |
| Session-only credentials, expiry, logout | Yes | Yes; bound to instance |
| Search, pagination, individual/bulk grants | Yes | Yes |
| Read-only repository-bound API | Contents/Metadata App permissions | read_api plus local project grant |
| Full local WASM scan, anchors, baseline comparison | Yes | Yes |
| Verified session blob cache and controls | Yes | Yes; origin included in key |
| Archive batching | Public snapshots only | Public and authorized private archive endpoint |
| Configurable file count and byte bounds | Yes | Yes |
| Submodule omission with explicit notice | Yes | Yes |
| Hash deep links | `#facet-atlas/records` | `#facet-atlas/records` |
| Path deep links | `/OWNER/REPO/atlas/records` | `/GROUP/PROJECT/-/atlas/records` |
| `facet-ref`, `facet-base`, `facet-registry` | Yes | Yes |
| Repository navigation and mobile host | Yes | GitLab project DOM/sidebar; supported selectors |
| Chrome background / Firefox background | Service worker / event page | Same browser-specific packages |
| Runtime tab or local server | None | None |
| Automatic refresh/persistent encrypted vault | No | No |

GitHub App installation can limit provider-side repository scope. GitLab `read_api`
is broader at the provider; project grants are enforced locally by the extension.
This distinction remains even when every user-facing control is available.
GitLab versions/custom themes may change project DOM selectors. There is no claim
that every historical self-hosted version or proprietary customization was tested.

## Security and verification

Only an explicit settings-page gesture can request a new host permission. Dynamic
content scripts are registered for added hosts and removed with an instance.
Private requests reject other origins, ports, projects, redirects and write methods.
Reader assets are web-accessible on HTTPS hosts to enable user-added instances;
that declaration grants no network permission. Reader sessions remain bound to
extension origin, source tab and a random session ID before data is transferred.

`browser/tests/gitlab.test.mjs` covers PKCE, state, token scopes, cancellation,
instance isolation, expiry, local grants, URL restrictions, dynamic registration,
deep links and public/private access. The shared scanner has native/WASM parity
checks.

Sources: [GitLab OAuth](https://docs.gitlab.com/api/oauth2/),
[repository files API](https://docs.gitlab.com/api/repository_files/),
[WebExtension identity](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/identity),
[dynamic content scripts](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/scripting/registerContentScripts).
