# Token lifetime and local storage

Atlas needs a GitHub or GitLab access token to list the private repositories your account can access and read the files you select for a local registry scan. Public repositories can be read anonymously.

## Implemented policy

Tokens live only in trusted extension session storage. Non-secret settings and
GitLab instance/client IDs may live in local storage. The retention setting is
15 minutes, 1 hour, 4 hours or 8 hours. A token is removed at the earlier of the
local deadline and its provider expiry, or at browser/extension shutdown. A
shorter setting applies immediately; a longer setting never extends a live token.
Refresh tokens are discarded. No client secret or app private key is packaged.

“All available repositories” grants the current provider-visible set, after a
fresh list. It does not automatically authorize future repositories or extend
GitHub installation permissions. GitLab's read_api token has account-wide provider
permissions; local project grants restrict this extension's use of that token,
not the power of a stolen token.

## Cached repository files

The snapshot cache keys verified Git blobs by provider, forge origin and
repository, and separates private from public entries; it holds no account
identifier. Every cached blob is checked against its content hash when it is
written and when it is read, so a cache entry can only ever stand for the file
the selected tree names. Disconnecting an account, its expiry or a revoked
grant removes the private entries of that provider (and, for GitLab, of that
instance). The extension holds one account per provider at a time, one per
GitLab instance, so a private entry always belongs to the account currently
connected for its forge.

## Token expiry and security boundary

GitHub's expiring user access tokens normally last eight hours; refresh tokens
are a separate, longer-lived credential. GitLab supplies its own `expires_in`, which may be shorter than the
selected local retention. The UI applies that earlier expiry.

No protection is claimed against compromised extension code, an unlocked browser
process or a compromised operating system. Trusted extension documents share a
security boundary; settings pages are not cryptographically isolated from the
background. Secret values are never returned in account-control replies.

## References

- [GitHub token lifecycle and best practices](https://docs.github.com/en/apps/creating-github-apps/about-creating-github-apps/best-practices-for-creating-a-github-app)
- [GitLab OAuth and expiry](https://docs.gitlab.com/api/oauth2/)
