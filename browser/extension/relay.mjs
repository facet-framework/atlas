// @facet: workspace/hosting/browser-extension
// @facet-role: related
import { repositoryTransfers } from "../repository/repository-transfer.mjs";
import { runtimeTabs } from "./runtime-tabs.mjs";
import { context } from "./hosts/routes.mjs";
import { label } from "./labels.mjs";
const RUNTIME = "http://127.0.0.1:4173";
const PREFIX = "atlas:";
const MIB = 1024 * 1024;
// A corpus larger than this is refused outright.
export const RESULT_LIMIT_BYTES = 8 * MIB;
// storage.session holds credentials, grants and session states in one quota
// (10 MB in Chromium). A result is persisted only while it has not reached its
// reader, and only if this much room stays free for everything else.
export const SESSION_HEADROOM_BYTES = 1 * MIB;
const SESSION_QUOTA_BYTES = 10 * MIB;
/**
 * Whether url is this extension's own page at path. Chromium serves
 * web-accessible pages under a per-session dynamic id (use_dynamic_url), and
 * runtime.getURL then names that id, while the loaded document and its sender
 * URL keep the static extension id. Both name this extension; Firefox has a
 * single per-install host.
 */
export function ownPage(api, url, path) {
  const actual = new URL(url || "about:blank");
  const expected = new URL(api.runtime.getURL(path));
  return (
    actual.protocol === expected.protocol &&
    actual.pathname === expected.pathname &&
    (actual.host === expected.host ||
      (actual.protocol === "chrome-extension:" &&
        actual.host === api.runtime.id))
  );
}
const byteLength = (value) =>
  new TextEncoder().encode(JSON.stringify(value)).byteLength;
export function installRelay(
  api,
  {
    account,
    loadRepository,
    preflight,
    native = false,
    releaseCacheSpace,
    ready = Promise.resolve(),
  } = {},
) {
  const readers = new Map();
  const progressStates = new Map();
  // Results stay in worker memory until their session ends. Storage keeps a
  // copy only until the reader received it, so it survives a worker restart
  // without holding up to 8 MiB per tab in the shared session quota.
  const results = new Map();
  async function roomFor(bytes) {
    const quota = api.storage.session.QUOTA_BYTES ?? SESSION_QUOTA_BYTES;
    const used = (await api.storage.session.getBytesInUse?.(null)) ?? 0;
    return used + bytes + SESSION_HEADROOM_BYTES <= quota;
  }
  function deliver(port, message) {
    if (!port) return false;
    try {
      port.postMessage(message);
      return true;
    } catch {
      return false;
    }
  }
  const runtimes = runtimeTabs(api);
  // Session updates are read-modify-write. Serialize runtime arrivals, attachment
  // and route changes so an early result cannot be overwritten by a stale route.
  let pending = Promise.resolve();
  const run = (task) => {
    const result = pending.then(task);
    pending = result.catch(() => {});
    return result;
  };
  const key = (session) => PREFIX + session;
  async function read(session) {
    if (typeof session !== "string") throw new Error("Missing session");
    const value = (await api.storage.session.get(key(session)))[key(session)];
    if (!value) throw new Error("Unknown Atlas session");
    return value;
  }
  const save = async (session, state) => {
    try {
      await api.storage.session.set({ [key(session)]: state });
    } catch (error) {
      if (!releaseCacheSpace) throw error;
      await releaseCacheSpace();
      await api.storage.session.set({ [key(session)]: state });
    }
  };
  function source(state, sender) {
    const actual = context(
      sender.url || "",
      state.target.provider === "gitlab" ? state.target.repo : undefined,
      [state.target.origin || "https://gitlab.com"],
    );
    if (
      sender.tab?.id !== state.source ||
      !actual ||
      actual.repo !== state.target.repo ||
      actual.provider !== state.target.provider ||
      (actual.origin || "https://gitlab.com") !==
        (state.target.origin || "https://gitlab.com")
    )
      throw new Error("Repository context mismatch");
  }
  async function authorizeRuntime(session, sender) {
    const state = await read(session);
    const url = new URL(sender.url || "about:blank");
    if (state.native) {
      if (
        sender.tab?.id !== state.source ||
        !ownPage(api, sender.url, "reader.html") ||
        url.searchParams.get("session") !== session
      )
        throw new Error("Unknown native scanner session");
      return state;
    }
    if (
      (sender.frameId && sender.frameId !== 0) ||
      sender.tab?.id !== state.runtime ||
      url.origin !== RUNTIME ||
      url.pathname !== "/" ||
      url.searchParams.get("session") !== session
    )
      throw new Error("Unknown runtime session");
    return state;
  }
  const transfers =
    loadRepository &&
    repositoryTransfers(
      loadRepository,
      (session, sender) =>
        run(async () => {
          const state = await authorizeRuntime(session, sender);
          const tab = await api.tabs.get(state.source);
          source(state, { url: tab.url, tab });
          return state;
        }),
      (session) =>
        run(async () => {
          const state = await read(session);
          await save(session, { ...state, privateRead: true });
        }),
      (tab, session, done, total) => {
        const progress = { kind: "facet-repository-progress", done, total };
        progressStates.set(session, progress);
        try {
          readers.get(session)?.postMessage(progress);
        } catch {}
        void api.tabs
          .sendMessage(tab, {
            kind: "facet-repository-progress",
            session,
            done,
            total,
          })
          .catch(() => {});
      },
    );
  async function clearPrivate(provider, origin) {
    return run(async () => {
      for (const [name, state] of Object.entries(
        await api.storage.session.get(null),
      )) {
        if (
          !name.startsWith(PREFIX) ||
          !state.privateRead ||
          (provider && state.target.provider !== provider) ||
          (origin && (state.target.origin || "https://gitlab.com") !== origin)
        )
          continue;
        const session = name.slice(PREFIX.length);
        transfers?.clear(session);
        progressStates.delete(session);
        results.delete(session);
        readers.get(session)?.disconnect();
        readers.delete(session);
        await api.storage.session.remove(name);
        await api.tabs
          .sendMessage(state.source, { kind: "facet-session-cleared", session })
          .catch(() => {});
        await runtimes.removed(state.source);
      }
    });
  }
  async function handle(m, sender) {
    if (m.kind === "facet-start") {
      const state = {
        source: sender.tab?.id,
        target: m.target,
        route: m.target?.route || "/",
        ...(native ? { native: true } : {}),
      };
      source(state, sender);
      const session = crypto.randomUUID();
      const url = new URL(RUNTIME);
      url.searchParams.set("session", session);
      url.searchParams.set("target", JSON.stringify(m.target));
      // Save before opening: a fast runtime may return before tabs.create resolves.
      await save(session, state);
      try {
        const tab = native
          ? { id: state.source }
          : await runtimes.launch(state.source, url.href);
        // The reloaded source owns a fresh session. Discard superseded results
        // and ports so late responses cannot reach its new reader.
        for (const [name, previous] of Object.entries(
          await api.storage.session.get(null),
        )) {
          if (
            name.startsWith(PREFIX) &&
            name !== key(session) &&
            previous.source === state.source
          ) {
            const oldSession = name.slice(PREFIX.length);
            transfers?.clear(oldSession);
            progressStates.delete(oldSession);
            results.delete(oldSession);
            readers.get(oldSession)?.disconnect();
            readers.delete(oldSession);
            await api.storage.session.remove(name);
          }
        }
        const current = await read(session);
        await save(session, { ...current, runtime: tab.id });
      } catch (error) {
        await api.storage.session.remove(key(session));
        throw error;
      }
      return { session };
    }
    const state = await read(m.session);
    if (m.kind === "facet-runtime-result") {
      await authorizeRuntime(m.session, sender);
      const bytes = byteLength(m);
      if (bytes > RESULT_LIMIT_BYTES)
        throw new Error(
          label(
            "ui.browser-extension.relay-registry-larger-than-8-mib-extension",
          ),
        );
      results.set(m.session, m);
      const { result: _previous, ...rest } = state;
      if (deliver(readers.get(m.session), m))
        await save(m.session, { ...rest, delivered: true });
      // Not attached yet: keep a copy for the reader across a worker restart
      // when the shared quota allows it; worker memory holds it either way.
      else if (await roomFor(bytes))
        await save(m.session, { ...rest, result: m });
      else await save(m.session, rest);
      await api.tabs
        .sendMessage(state.source, {
          kind: "facet-delivered",
          session: m.session,
        })
        .catch(() => {});
      return { ok: true };
    }
    if (m.kind === "facet-stop") {
      // A host SPA may already have navigated away from the repository. Its
      // own tab may still release its old session; other tabs cannot.
      if (sender.tab?.id !== state.source)
        throw new Error("Repository tab mismatch");
      transfers?.clear(m.session);
      progressStates.delete(m.session);
      results.delete(m.session);
      readers.get(m.session)?.disconnect();
      readers.delete(m.session);
      await api.storage.session.remove(key(m.session));
      return { ok: true };
    }
    source(state, sender);
    if (m.kind === "facet-mobile-mode") {
      await save(m.session, { ...state, mobile: m.locked === true });
      readers
        .get(m.session)
        ?.postMessage({ kind: "facet-mobile-mode", locked: m.locked === true });
      return { ok: true };
    }
    if (m.kind === "facet-route") {
      if (
        typeof m.route !== "string" ||
        !m.route.startsWith("/") ||
        m.route.startsWith("//")
      )
        throw new Error("Invalid Atlas route");
      await save(m.session, { ...state, route: m.route });
      readers
        .get(m.session)
        ?.postMessage({ kind: "facet-route", route: m.route });
      return { ok: true };
    }
    throw new Error("Unknown message");
  }
  async function dispatch(m, sender) {
    await ready;
    if (m?.kind === "facet-open-account") {
      source({ source: sender.tab?.id, target: m.target }, sender);
      await api.tabs.create({
        url:
          api.runtime.getURL("account.html") +
          (m.target.provider === "gitlab"
            ? "#gitlab"
            : "?repo=" + encodeURIComponent(m.target.repo) + "#github"),
        openerTabId: sender.tab.id,
      });
      return { ok: true };
    }
    if (m?.kind === "facet-start" && preflight) {
      source({ source: sender.tab?.id, target: m.target }, sender);
      const access = await preflight(m.target);
      if (!access.allowed)
        return {
          accessRequired: true,
          ...(access.installation ? { installation: access.installation } : {}),
        };
      const tab = await api.tabs.get(sender.tab.id);
      source(
        { source: sender.tab.id, target: m.target },
        { url: tab.url, tab },
      );
      return run(() => handle(m, sender));
    }
    if (m?.kind === "facet-account") {
      if (
        !account ||
        !ownPage(api, sender.url, "account.html") ||
        sender.frameId !== 0 ||
        sender.id !== api.runtime.id
      )
        return Promise.reject(
          new Error("Account controls require the extension settings page"),
        );
      return account(m);
    }
    if (m?.kind === "facet-repository-read") {
      if (!transfers)
        return Promise.reject(new Error("Snapshot loading unavailable"));
      return transfers.read(m, sender);
    }
    return run(() => handle(m, sender));
  }
  api.runtime.onMessage.addListener((m, sender, respond) => {
    dispatch(m, sender).then(respond, (error) =>
      respond({ error: error.message }),
    );
    return true;
  });
  api.runtime.onConnect.addListener((port) => {
    if (port.name !== "atlas-reader") return;
    let session;
    let chain = Promise.resolve();
    port.onMessage.addListener((message) => {
      chain = chain
        .then(() =>
          run(async () => {
            await ready;
            if (!session) {
              if (message.kind !== "attach")
                throw new Error("Reader must attach first");
              const state = await read(message.session);
              const url = new URL(port.sender?.url || "about:blank");
              if (
                !ownPage(api, port.sender?.url, "reader.html") ||
                port.sender?.tab?.id !== state.source ||
                url.searchParams.get("session") !== message.session
              )
                throw new Error("Reader session mismatch");
              session = message.session;
              readers.get(session)?.disconnect();
              readers.set(session, port);
              port.postMessage({ kind: "facet-route", route: state.route });
              if (state.mobile)
                port.postMessage({ kind: "facet-mobile-mode", locked: true });
              if (progressStates.has(session))
                port.postMessage(progressStates.get(session));
              const result = state.result ?? results.get(session);
              if (result) {
                port.postMessage(result);
                results.set(session, result);
                // Delivered: the stored copy is no longer needed.
                if (state.result) {
                  const { result: _delivered, ...rest } = state;
                  await save(session, { ...rest, delivered: true });
                }
              } else if (state.native)
                port.postMessage({ kind: "facet-native-start" });
              // Delivered before a worker restart: the result is gone and the
              // runtime has finished, so only a new read can supply it.
              else if (state.delivered)
                port.postMessage({
                  kind: "facet-runtime-result",
                  error: label(
                    "ui.browser-extension.relay-registry-was-already-handed-over-reload",
                  ),
                });
              return;
            }
            const state = await read(session);
            if (
              message.kind === "facet-reader-route" &&
              typeof message.route === "string" &&
              message.route.startsWith("/") &&
              !message.route.startsWith("//")
            ) {
              await save(session, { ...state, route: message.route });
              await api.tabs.sendMessage(state.source, {
                kind: message.kind,
                session,
                route: message.route,
              });
            } else if (
              message.kind === "facet-reader-retry" ||
              message.kind === "facet-reader-exit"
            ) {
              await api.tabs.sendMessage(state.source, {
                kind: message.kind,
                session,
              });
            }
          }),
        )
        .catch((error) => {
          try {
            port.postMessage({
              kind: "facet-runtime-result",
              error: error.message,
            });
          } catch {}
        });
    });
    port.onDisconnect.addListener(() => {
      if (readers.get(session) === port) readers.delete(session);
    });
  });
  api.tabs.onRemoved.addListener((id) =>
    run(async () => {
      await runtimes.removed(id);
      for (const [name, state] of Object.entries(
        await api.storage.session.get(null),
      )) {
        if (!name.startsWith(PREFIX)) continue;
        if (state.source === id) {
          transfers?.clear(name.slice(PREFIX.length));
          progressStates.delete(name.slice(PREFIX.length));
          results.delete(name.slice(PREFIX.length));
          readers.get(name.slice(PREFIX.length))?.disconnect();
          readers.delete(name.slice(PREFIX.length));
          await api.storage.session.remove(name);
        } else if (
          state.runtime === id &&
          !state.result &&
          !state.delivered &&
          !results.has(name.slice(PREFIX.length))
        ) {
          transfers?.clear(name.slice(PREFIX.length));
          progressStates.delete(name.slice(PREFIX.length));
          const result = {
            kind: "facet-runtime-result",
            error: label(
              "ui.browser-extension.relay-runtime-tab-closed-before-registry-was",
            ),
          };
          await api.storage.session.set({ [name]: { ...state, result } });
          readers.get(name.slice(PREFIX.length))?.postMessage(result);
        }
      }
    }),
  );
  /**
   * A reader session for the inspection overlay: the reader page framed into
   * a paired page shows a corpus the overlay already read. The pairing the
   * person made for that page's origin authorises it, not a forge page; the
   * reader still has to sit in that page's tab.
   */
  function openReader({ tab, corpus, route, target }) {
    return run(async () => {
      const session = crypto.randomUUID();
      results.set(session, { kind: "facet-runtime-result", corpus });
      // Only worker memory holds the corpus; after a restart the reader asks
      // for a new read, as for any delivered session.
      await save(session, {
        source: tab,
        target,
        route,
        overlay: true,
        delivered: true,
        ...(target.provider === "local" ? {} : { privateRead: true }),
      });
      return session;
    });
  }
  function closeReader(session) {
    return run(async () => {
      const state = (await api.storage.session.get(key(session)))[key(session)];
      if (!state?.overlay) return;
      results.delete(session);
      readers.get(session)?.disconnect();
      readers.delete(session);
      await api.storage.session.remove(key(session));
    });
  }
  return { handle: dispatch, clearPrivate, openReader, closeReader };
}
