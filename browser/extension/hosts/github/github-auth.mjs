import { boundedBytes, boundedStream } from "../../../repository/bounded-bytes.mjs";
import { fetchRead, rateLimitError } from "../../../repository/network.mjs";
import { MAX_DOWNLOAD_LIMIT } from "../../../repository/limits.mjs";
import { label } from "../../labels.mjs";
// @facet: workspace/hosting/browser-extension
// @facet-role: primary
// Credentials never leave this background-only module, including through errors.
const API = "https://api.github.com";
const GITHUB = "https://github.com";
export const FACET_APP = Object.freeze({
  owner: "facet-framework",
  ownerId: 318756409,
  slug: "facet-atlas",
});
const MAX_AGE = 8 * 60 * 60 * 1000;
export function githubAuth({
  fetcher = fetch,
  now = Date.now,
  onDisconnect = () => {},
  onRevoke = () => {},
  getRetentionMs = async () => MAX_AGE,
  session,
} = {}) {
  let app,
    pending,
    credential,
    user,
    expires = 0,
    issuedAt = 0,
    generation = 0,
    timer;
  let lifetime = new AbortController();
  const flights = new Map();
  const single = (key, task) => {
    if (flights.has(key)) return flights.get(key);
    const promise = task().finally(() => {
      if (flights.get(key) === promise) flights.delete(key);
    });
    flights.set(key, promise);
    return promise;
  };
  const approved = new Set();
  const offered = new Map();
  const key = "facet-github-auth";
  let writes = Promise.resolve();
  function persist() {
    const value =
      credential || pending
        ? {
            app,
            pending,
            credential,
            user,
            expires,
            issuedAt,
            approved: [...approved],
            offered: [...offered],
          }
        : null;
    writes = writes
      .catch(() => {})
      .then(() =>
        session
          ? value
            ? session.set({ [key]: value })
            : session.remove(key)
          : undefined,
      );
    return writes;
  }
  const ready = (async () => {
    if (!session) return;
    const saved = (await session.get(key))[key];
    if (!saved) return;
    if (
      saved.credential &&
      saved.expires > now() &&
      saved.expires <= now() + MAX_AGE
    ) {
      ({ app, credential, user, expires } = saved);
      issuedAt = saved.issuedAt || expires - MAX_AGE;
      for (const repo of saved.approved || []) approved.add(repo);
      for (const entry of saved.offered || []) offered.set(...entry);
      timer = setTimeout(() => {
        void disconnect();
      }, expires - now());
      timer.unref?.();
    } else if (!saved.credential && saved.pending?.until > now()) {
      ({ app, pending } = saved);
    } else await session.remove(key);
  })();
  // Errors leave this module as labels only: never a URL, header or token.
  function failure(error, signal) {
    if (error.retryAt || /byte limit/.test(error.message)) return error;
    if (signal.aborted)
      return new Error(label("ui.browser-extension-hosts-github.github-auth-github-connection-ended-request"));
    return new Error(label("ui.browser-extension-hosts-github.github-auth-github-not-reachable"));
  }
  /**
   * One GitHub request, its body bounded. `stream` hands the body on as it
   * arrives, so the caller's own smaller limit stops the read early;
   * `check` runs before each chunk and may end it. Otherwise the body is read
   * whole within the limit.
   */
  async function request(url, options = {}, { stream = false, check = () => {} } = {}) {
    const signal = AbortSignal.any([
      lifetime.signal,
      AbortSignal.timeout(30000),
      ...(options.signal ? [options.signal] : []),
    ]);
    // A streamed repository body may be as large as the largest download
    // limit the settings allow; the read's own limit stops it earlier.
    const limit = stream
      ? MAX_DOWNLOAD_LIMIT
      : url.includes("/repos/")
        ? 64 * 1024 * 1024
        : 4 * 1024 * 1024;
    try {
      const init = {
        ...options,
        credentials: "omit",
        redirect: "error",
        cache: "no-store",
        signal,
      };
      const res =
        options.method && options.method !== "GET"
          ? await fetcher(url, init)
          : await fetchRead(fetcher, url, init);
      const limited = rateLimitError(res);
      if (limited) {
        await res.body?.cancel().catch(() => {});
        throw limited;
      }
      if (stream) {
        if (signal.aborted) {
          await res.body?.cancel().catch(() => {});
          signal.throwIfAborted();
        }
        // Read under the same timeout and cancellation scope as the caller
        // asks for it; never buffer unbounded private data. The caller's own
        // check error reaches it unchanged.
        let ended;
        const body = boundedStream(res.body, limit, {
          check: () => {
            signal.throwIfAborted();
            try {
              check();
            } catch (error) {
              ended = error;
              throw error;
            }
          },
          fail: (error) => (error === ended ? error : failure(error, signal)),
        });
        return new Response(body, { status: res.status });
      }
      // Consume under the same timeout and cancellation scope; never buffer unbounded private data.
      const bytes = await boundedBytes(res.body, limit, signal);
      return new Response(bytes.length ? bytes : null, { status: res.status });
    } catch (error) {
      throw failure(error, signal);
    }
  }
  async function json(url, options) {
    const res = await request(url, options);
    if (!res.ok) throw new Error(`GitHub: HTTP ${res.status}`);
    try {
      return await res.json();
    } catch {
      throw new Error("Invalid GitHub response.");
    }
  }
  async function disconnect() {
    await ready;
    generation++;
    lifetime.abort();
    lifetime = new AbortController();
    flights.clear();
    credential = undefined;
    pending = undefined;
    user = undefined;
    expires = 0;
    approved.clear();
    offered.clear();
    clearTimeout(timer);
    await persist();
    await onDisconnect();
  }
  async function alive() {
    await ready;
    if (credential && now() >= expires) await disconnect();
    if (!credential) throw new Error(label("ui.browser-extension-hosts-github.github-auth-connect-github-first"));
  }
  const headers = () => ({
    Accept: "application/vnd.github+json",
    Authorization: `Bearer ${credential}`,
    "X-GitHub-Api-Version": "2022-11-28",
  });
  async function authenticated(path) {
    await alive();
    const ticket = generation;
    const res = await request(API + path, { headers: headers() });
    if (res.status === 401) {
      await disconnect();
      throw new Error(label("ui.browser-extension-hosts-github.github-auth-github-sign-expired-connect-again"));
    }
    if (ticket !== generation) throw new Error(label("ui.browser-extension-hosts-github.github-auth-github-connection-ended"));
    if (!res.ok) throw new Error(`GitHub: HTTP ${res.status}`);
    return res.json();
  }
  async function status() {
    await ready;
    if (credential && now() >= expires) await disconnect();
    if (pending && now() >= pending.until) {
      pending = undefined;
      await persist();
    }
    return {
      connected: !!credential,
      login: user,
      expiresAt: expires || null,
      approved: [...approved],
      clientId: app?.client_id,
      pending: pending
        ? {
            code: pending.user_code,
            expiresAt: pending.until,
            interval: pending.interval,
          }
        : null,
    };
  }
  async function begin() {
    await ready;
    if (credential || pending)
      throw new Error(
        label("ui.browser-extension-hosts-github.github-auth-connection-already-active"),
      );
    const ticket = generation;
    let info;
    try {
      info = await json(`${API}/apps/${FACET_APP.slug}`);
    } catch (error) {
      if (error.message === "GitHub: HTTP 404")
        throw new Error(
          label("ui.browser-extension-hosts-github.github-auth-official-facet-github-app-not"),
        );
      throw error;
    }
    if (
      info.owner?.id !== FACET_APP.ownerId ||
      info.owner?.login !== FACET_APP.owner ||
      info.slug !== FACET_APP.slug ||
      !/^(Iv1\.|Iv23li)[A-Za-z0-9]+$/.test(info.client_id || "") ||
      !Number.isSafeInteger(info.id)
    )
      throw new Error(
        label("ui.browser-extension-hosts-github.github-auth-official-facet-github-app-not-set"),
      );
    const perms = info.permissions || {};
    if (
      perms.contents !== "read" ||
      Object.entries(perms).some(
        ([key, value]) =>
          !["contents", "metadata"].includes(key) || value !== "read",
      )
    )
      throw new Error(
        label("ui.browser-extension-hosts-github.github-auth-facet-app-asks-unexpected"),
      );
    const data = await json(GITHUB + "/login/device/code", {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        client_id: info.client_id,
        scope: "offline_access",
      }).toString(),
    });
    if (ticket !== generation) throw new Error(label("ui.browser-extension-hosts-github.github-auth-sign-cancelled"));
    if (
      data.verification_uri !== GITHUB + "/login/device" ||
      !/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(data.user_code || "") ||
      typeof data.device_code !== "string" ||
      !Number.isFinite(data.expires_in) ||
      data.expires_in <= 0 ||
      data.expires_in > 900
    )
      throw new Error(label("ui.browser-extension-hosts-github.github-auth-github-device-sign-not-available"));
    app = info;
    const interval = Math.min(900, Math.max(5, Number(data.interval) || 5));
    pending = {
      device_code: data.device_code,
      user_code: data.user_code,
      interval,
      next: now() + interval * 1000,
      until: now() + data.expires_in * 1000,
    };
    await persist();
    return status();
  }
  async function poll() {
    await ready;
    // The background alarm may have completed the same device flow.
    if (credential && !pending) return status();
    if (!pending || now() >= pending.until) {
      pending = undefined;
      await persist();
      throw new Error(label("ui.browser-extension-hosts-github.github-auth-sign-expired-start-again"));
    }
    if (now() < pending.next) return status();
    const flow = pending,
      ticket = generation;
    flow.next = now() + flow.interval * 1000;
    await persist();
    const data = await json(GITHUB + "/login/oauth/access_token", {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        client_id: app.client_id,
        device_code: flow.device_code,
        grant_type: "urn:ietf:params:oauth:grant-type:device_code",
      }).toString(),
    });
    if (ticket !== generation || flow !== pending)
      throw new Error(label("ui.browser-extension-hosts-github.github-auth-sign-cancelled"));
    if (data.error === "authorization_pending") return status();
    if (data.error === "slow_down") {
      flow.interval += 5;
      flow.next = now() + flow.interval * 1000;
      await persist();
      return status();
    }
    pending = undefined;
    await persist();
    if (data.error === "access_denied")
      throw new Error(label("ui.browser-extension-hosts-github.github-auth-github-declined-sign-start-again"));
    if (data.error === "expired_token")
      throw new Error(label("ui.browser-extension-hosts-github.github-auth-sign-code-expired-start-again"));
    if (
      data.error ||
      typeof data.access_token !== "string" ||
      !data.access_token.startsWith("ghu_") ||
      data.token_type?.toLowerCase() !== "bearer" ||
      !Number.isFinite(data.expires_in) ||
      data.expires_in <= 0 ||
      data.expires_in * 1000 > MAX_AGE
    )
      throw new Error(
        label("ui.browser-extension-hosts-github.github-auth-github-declined-sign-token-does"),
      );
    const retention = await getRetentionMs();
    if (!Number.isFinite(retention) || retention <= 0 || retention > MAX_AGE)
      throw new Error("Invalid sign-in retention.");
    if (ticket !== generation) throw new Error(label("ui.browser-extension-hosts-github.github-auth-sign-cancelled"));
    credential = data.access_token;
    // Deliberately do not retain data.refresh_token. Reauthentication is explicit.
    issuedAt = now();
    expires = issuedAt + Math.min(retention, data.expires_in * 1000);
    timer = setTimeout(() => {
      void disconnect();
    }, expires - now());
    timer.unref?.();
    try {
      user = (await authenticated("/user")).login;
    } catch {
      await disconnect();
      throw new Error(label("ui.browser-extension-hosts-github.github-auth-github-account-could-not-confirmed"));
    }
    await persist();
    return status();
  }
  async function repositories() {
    await alive();
    const ticket = generation;
    const repos = new Map();
    for (let page = 1; ; page++) {
      if (page > 20) throw new Error(label("ui.browser-extension-hosts-github.github-auth-too-many-github-installations"));
      const data = await authenticated(
        `/user/installations?per_page=100&page=${page}`,
      );
      for (const installation of data.installations || []) {
        if (installation.app_id !== app.id || installation.suspended_at)
          continue;
        for (let p = 1; ; p++) {
          if (p > 50) throw new Error(label("ui.browser-extension-hosts-github.github-auth-too-many-granted-repositories"));
          const list = await authenticated(
            `/user/installations/${installation.id}/repositories?per_page=100&page=${p}`,
          );
          for (const repo of list.repositories || [])
            if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo.full_name))
              repos.set(repo.full_name.toLowerCase(), repo.full_name);
          if ((list.repositories || []).length < 100) break;
        }
      }
      if ((data.installations || []).length < 100) break;
    }
    if (ticket !== generation) throw new Error(label("ui.browser-extension-hosts-github.github-auth-github-connection-ended"));
    offered.clear();
    for (const [k, v] of repos) offered.set(k, v);
    await persist();
    return [...repos.values()].sort();
  }
  async function approve(repo) {
    await alive();
    const key = String(repo).toLowerCase();
    if (!offered.has(key))
      throw new Error(label("ui.browser-extension-hosts-github.github-auth-repository-not-granted-app"));
    approved.add(key);
    await persist();
    return status();
  }
  async function approveAll() {
    await alive();
    const ticket = generation;
    await repositories();
    await alive();
    if (ticket !== generation) throw new Error(label("ui.browser-extension-hosts-github.github-auth-github-connection-ended"));
    approved.clear();
    for (const key of offered.keys()) approved.add(key);
    await persist();
    return status();
  }
  async function limitRetention(ms) {
    await ready;
    if (!Number.isFinite(ms) || ms <= 0 || ms > MAX_AGE)
      throw new Error("Invalid sign-in retention.");
    if (!credential) return status();
    expires = Math.min(expires, issuedAt + ms);
    clearTimeout(timer);
    if (expires <= now()) {
      await disconnect();
      return status();
    }
    timer = setTimeout(() => {
      void disconnect();
    }, expires - now());
    timer.unref?.();
    await persist();
    return status();
  }
  async function revoke(repo) {
    await alive();
    approved.delete(String(repo).toLowerCase());
    generation++;
    lifetime.abort();
    lifetime = new AbortController();
    await persist();
    await onRevoke();
    return status();
  }
  async function hasApproval(repo) {
    await alive();
    return approved.has(repo.toLowerCase());
  }
  function repositoryFetcher(repo) {
    const key = repo.toLowerCase();
    return async (input, options = {}) => {
      await alive();
      if (!approved.has(key))
        throw new Error(
          label("ui.browser-extension-hosts-github.github-auth-grant-repository-facet-extension"),
        );
      const ticket = generation;
      let url = new URL(input),
        accept = "application/vnd.github+json";
      if (url.origin === "https://raw.githubusercontent.com") {
        const parts = url.pathname.slice(1).split("/");
        // Only a commit-pinned file of the approved repository.
        if (
          parts.slice(0, 2).join("/").toLowerCase() !== key ||
          !/^[a-f0-9]{40,64}$/i.test(parts[2] || "")
        )
          throw new Error("Repository request refused.");
        url = new URL(
          `${API}/repos/${parts.slice(0, 2).join("/")}/contents/${parts.slice(3).join("/")}?ref=${parts[2]}`,
        );
        accept = "application/vnd.github.raw+json";
      }
      const prefix = `/repos/${key}`;
      const path = url.pathname.toLowerCase();
      const suffix = path.slice(prefix.length);
      if (
        url.origin !== API ||
        url.username ||
        url.password ||
        url.hash ||
        !path.startsWith(prefix) ||
        !(suffix === "" || /^\/(commits|git\/trees|contents)\//.test(suffix)) ||
        (options.method && options.method !== "GET")
      )
        throw new Error("Repository request refused.");
      // A disconnect, a revoke or the expiry ends the body: no private byte
      // is handed on after the connection that read it ended.
      const current = () => {
        if (ticket !== generation || now() >= expires)
          throw new Error(label("ui.browser-extension-hosts-github.github-auth-github-connection-ended"));
      };
      // Streamed, so the caller's limit stops an oversized body early
      // instead of after it was read whole.
      const res = await request(
        url.href,
        {
          signal: options.signal,
          headers: { ...headers(), Accept: accept },
        },
        { stream: true, check: current },
      );
      if (res.status === 401) {
        // A cancel that fails must not skip the disconnect or reach the caller.
        await res.body?.cancel().catch(() => {});
        await disconnect();
        throw new Error(label("ui.browser-extension-hosts-github.github-auth-github-sign-expired-connect-again"));
      }
      try {
        current();
      } catch (error) {
        await res.body?.cancel().catch(() => {});
        throw error;
      }
      // Never forward upstream URLs, headers or response objects to page code.
      return new Response(res.body, { status: res.status });
    };
  }
  return {
    status,
    begin: () => single("begin", begin),
    poll: () => single("poll", poll),
    async installationFor(owner) {
      await alive();
      for (let page = 1; page <= 20; page++) {
        const data = await authenticated(`/user/installations?per_page=100&page=${page}`);
        const list = data.installations || [];
        if (list.some(i => i.app_id === app.id && !i.suspended_at && i.account?.login?.toLowerCase() === owner.toLowerCase())) return true;
        if (list.length < 100) return false;
      }
      throw new Error("Installation list incomplete.");
    },
    repositories: () => single("repositories", repositories),
    revoke,
    approveAll,
    limitRetention,
    approve,
    disconnect,
    hasApproval,
    repositoryFetcher,
  };
}
