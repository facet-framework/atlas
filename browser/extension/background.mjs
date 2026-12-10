// @facet: workspace/hosting/browser-extension
// @facet-role: related
import { extension } from "./extension-api.mjs";
import { label } from "./labels.mjs";
import { installRelay } from "./relay.mjs";
import { githubAuth } from "./hosts/github/github-auth.mjs";
import { githubAccess } from "./hosts/github/github-access.mjs";
import { readRepository } from "../repository/repository.mjs";
import { blobCache } from "../repository/blob-cache.mjs";
import { trustedSession } from "./session-storage.mjs";
import { readerSettings } from "./settings.mjs";
import { gitlabService } from "./hosts/gitlab/gitlab-service.mjs";
import { authAlarms } from "./auth-alarms.mjs";
import { installOverlay } from "../overlay/service.mjs";
import { overlayScanner } from "../overlay/scan-host.mjs";
const storageReady = trustedSession(extension.storage);
const session = Object.fromEntries(
  ["get", "set", "remove"].map((method) => [
    method,
    async (...args) => (await storageReady)[method](...args),
  ]),
);
import { sessionCacheStore } from "../repository/session-cache-store.mjs";
const files = blobCache(sessionCacheStore(session), { maxBytes: 96 * 1024 * 1024, maxEntries: 100000 });
const settings = readerSettings(extension.storage.local);
let relay, overlay;
async function clearPrivate(provider = "github", origin) {
  try {
    await files.clearPrivate(`${provider}:${origin ? origin + ":" : ""}`);
  } finally {
    // Pages showing records read with this account drop them and turn off.
    await overlay?.clearPrivate(provider, origin).catch(() => {});
    await relay.clearPrivate(provider, origin);
  }
}
const auth = githubAuth({
  session,
  onRevoke: clearPrivate,
  getRetentionMs: async () => (await settings.get()).retentionMinutes * 60000,
  onDisconnect: async () => {
    await extension.alarms.clear("facet-github-expiry");
    await clearPrivate();
  },
});
const alarms = authAlarms(extension.alarms, auth);
const gitlab = gitlabService(extension, session, settings, clearPrivate);
const accessFor = (target) =>
  target.provider === "gitlab"
    ? gitlab.access(target)
    : githubAccess(target, auth);
const forge = (target) =>
  target.origin || (target.provider === "gitlab" ? "https://gitlab.com" : "https://github.com");
// One snapshot reader for Atlas sessions and the overlay: access is checked
// on every read, and private reads use only the granted repository fetcher.
// Only the overlay asks for a private registry's opaque-token map
// (`surfaceRefs`), and only a read with an account can return it.
async function readTarget(target, progress, markPrivate, signal, { surfaceRefs = false } = {}) {
  signal?.throwIfAborted();
  const { maxFiles, maxDownloadMiB } = await settings.get();
  const access = await accessFor(target);
  if (!access.allowed)
    throw new Error(
      label("ui.browser-extension.background-no-repository-access-check-access-again"),
    );
  if (access.mode === "authenticated") {
    await markPrivate();
    return readRepository(
      target,
      (target.provider === "gitlab"
        ? await gitlab.get(target.origin || "https://gitlab.com")
        : auth
      ).repositoryFetcher(target.repo),
      progress,
      {
        cache: files.scope(
          `${target.provider}:${forge(target)}:${target.repo}`,
          true,
        ),
        signal,
        maxFiles,
        maxDownloadMiB,
        archive: target.provider === "gitlab",
        surfaceRefs,
      },
    );
  }
  try {
    return await readRepository(target, fetch, progress, {
      cache: files.scope(
        `${target.provider}:${forge(target)}:${target.repo}`,
      ),
      archive: true,
      signal,
      maxFiles,
      maxDownloadMiB,
    });
  } catch (error) {
    if (
      target.provider === "github" &&
      error.message === "Repository API: HTTP 404"
    )
      throw new Error(
        label("ui.browser-extension.background-repository-not-reachable-private-repository"),
      );
    throw error;
  }
}
let accountQueue = Promise.resolve();
relay = installRelay(extension, {
  native: __ATLAS_NATIVE_WASM__,
  ready: storageReady,
  preflight: accessFor,
  account(message) {
    if (message.action?.startsWith("gitlab-")) return gitlab.account(message);
    if (message.action === "disconnect")
      return auth.disconnect().then(() => alarms.sync());
    const task = accountQueue.then(async () => {
      switch (message.action) {
        case "status":
          return alarms.sync();
        case "begin":
          await auth.begin();
          return alarms.sync();
        case "poll": {
          try {
            return await auth.poll();
          } finally {
            await alarms.sync();
          }
        }
        case "revoke":
          return auth.revoke(message.repo);
        case "settings":
          return settings.get();
        case "save-settings": {
          const saved = await settings.set(message.settings);
          await auth.limitRetention(saved.retentionMinutes * 60000);
          await gitlab.limitRetention(saved.retentionMinutes * 60000);
          await alarms.sync();
          return saved;
        }
        case "approve-all":
          return auth.approveAll();
        case "cache-status":
          return files.stats();
        case "clear-cache":
          await files.clearAll();
          return files.stats();
        case "repositories":
          return { repositories: await auth.repositories() };
        case "approve":
          return auth.approve(message.repo);
        case "disconnect":
          await auth.disconnect();
          return alarms.sync();
        default:
          throw new Error("Unknown account action");
      }
    });
    accountQueue = task.catch(() => {});
    return task;
  },
  loadRepository: readTarget,
});
// Restore only browser-session credentials; clear stale private corpora otherwise.
void alarms
  .sync()
  .then((state) => {
    if (!state.connected) return clearPrivate();
  })
  .catch(() => {});
void storageReady.then(() => gitlab.restore()).catch(() => {});
extension.permissions.onRemoved.addListener(() => {
  void gitlab.restore().catch(() => {});
});
// The toolbar popup pairs a page with a repository and toggles the overlay.
overlay = installOverlay(extension, {
  native: __ATLAS_NATIVE_WASM__,
  // A read with an account is marked private, so disconnecting it reaches the
  // pages that show its records.
  loadSnapshot: (target, markPrivate = async () => {}) =>
    readTarget(target, () => {}, markPrivate, undefined, { surfaceRefs: true }),
  scan: overlayScanner(extension),
  // "Open in Atlas" shows the record in the extension's reader over the page.
  openReader: (options) => relay.openReader(options),
  closeReader: (session) => relay.closeReader(session),
});

extension.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "facet-gitlab-expiry") void gitlab.sync().catch(() => {});
  else void alarms.handle(alarm).catch(() => {});
});
