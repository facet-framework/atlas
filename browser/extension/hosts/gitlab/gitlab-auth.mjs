// @facet: workspace/hosting/browser-extension
// @facet-role: related
import { boundedBytes, boundedStream } from "../../../repository/bounded-bytes.mjs";
import { fetchRead, rateLimitError } from "../../../repository/network.mjs";
import { MAX_DOWNLOAD_LIMIT } from "../../../repository/limits.mjs";
import { safePath } from "../routes.mjs";
import { gitlabOrigin, instanceKey } from "../gitlab-origin.mjs";
import { label } from "../../labels.mjs";
// Errors this module raises carry no credentials or callback URLs.
const own = new WeakSet();
function fail(message) {
  const error = new Error(message);
  own.add(error);
  return error;
}
const MAX_AGE = 8 * 3600000;
const base64url = (bytes) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
const random = () => base64url(crypto.getRandomValues(new Uint8Array(32)));
export function gitlabAuth({
  origin,
  clientId,
  identity,
  session,
  fetcher = fetch,
  now = Date.now,
  getRetentionMs = async () => MAX_AGE,
  onDisconnect = async () => {},
}) {
  origin = gitlabOrigin(origin);
  const key = instanceKey(origin);
  let state,
    pending,
    generation = 0,
    controller = new AbortController(),
    loginFlight,
    listFlight;
  let writes = Promise.resolve();
  const ready = (async () => {
    const saved = (await session.get(key))[key];
    if (
      saved?.clientId === clientId &&
      saved.origin === origin &&
      saved.expires > now() &&
      saved.expires <= now() + MAX_AGE
    )
      state = saved;
    else await session.remove(key);
  })();
  function persist() {
    const value = state ? structuredClone(state) : undefined;
    const task = writes
      .catch(() => {})
      .then(() =>
        value ? session.set({ [key]: value }) : session.remove(key),
      );
    writes = task;
    return task;
  }
  async function disconnect() {
    await ready;
    generation++;
    controller.abort();
    controller = new AbortController();
    state = undefined;
    pending = undefined;
    loginFlight = undefined;
    listFlight = undefined;
    await persist();
    await onDisconnect();
  }
  async function status() {
    await ready;
    if (state && state.expires <= now()) await disconnect();
    return {
      origin,
      connected: !!state,
      login: state?.login,
      expiresAt: state?.expires || null,
      approved: state?.approved || [],
      pending: !!pending,
    };
  }
  async function alive() {
    if (!(await status()).connected)
      throw fail(label("ui.browser-extension-hosts-gitlab.gitlab-auth-connect-gitlab-instance-first"));
  }
  /**
   * One GitLab request. `stream` hands the body on as it arrives, bounded by
   * the largest download limit the settings allow, so the caller's own
   * smaller limit stops the read early; otherwise the body is read whole
   * within 64 MiB.
   */
  async function request(url, options = {}, authenticated = true, { stream = false } = {}) {
    if (authenticated) await alive();
    const ticket = generation;
    const parsed = new URL(url);
    if (
      parsed.origin !== origin ||
      parsed.username ||
      parsed.password ||
      parsed.hash
    )
      throw fail("GitLab request refused.");
    const signal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(30000),
      ...(options.signal ? [options.signal] : []),
    ]);
    const init = {
      ...options,
      credentials: "omit",
      redirect: "error",
      cache: "no-store",
      signal,
      headers: {
        Accept: "application/json",
        ...options.headers,
        ...(authenticated ? { Authorization: `Bearer ${state.token}` } : {}),
      },
    };
    let response;
    try {
      response =
        options.method === "POST"
          ? await fetcher(url, init)
          : await fetchRead(fetcher, url, init);
    } catch (error) {
      if (error.retryAt) throw error;
      throw fail(
        label("ui.browser-extension-hosts-gitlab.gitlab-auth-gitlab-request-cancelled-instance"),
      );
    }
    if (authenticated && response.status === 401) {
      // A cancel that fails must not skip the disconnect or reach the caller.
      await response.body?.cancel().catch(() => {});
      await disconnect();
      throw fail(label("ui.browser-extension-hosts-gitlab.gitlab-auth-gitlab-sign-expired"));
    }
    const limited = rateLimitError(response);
    if (limited) {
      await response.body?.cancel().catch(() => {});
      throw limited;
    }
    // A disconnect, a revoke or the expiry ends the body: no private byte is
    // handed on after the connection that read it ended.
    const current = () => {
      if (
        ticket !== generation ||
        (authenticated && (!state || state.expires <= now()))
      )
        throw fail(label("ui.browser-extension-hosts-gitlab.gitlab-auth-gitlab-connection-ended"));
    };
    if (stream) {
      try {
        current();
        signal.throwIfAborted();
      } catch (error) {
        await response.body?.cancel().catch(() => {});
        if (own.has(error)) throw error;
        throw fail(label("ui.browser-extension-hosts-gitlab.gitlab-auth-gitlab-request-cancelled-instance"));
      }
      const body = boundedStream(response.body, MAX_DOWNLOAD_LIMIT, {
        check: () => {
          current();
          signal.throwIfAborted();
        },
        // Only this module's own errors and the byte limit reach the reader.
        fail: (error) =>
          own.has(error) || /byte limit/.test(error.message)
            ? error
            : fail(label("ui.browser-extension-hosts-gitlab.gitlab-auth-gitlab-request-cancelled-instance")),
      });
      return new Response(body, { status: response.status });
    }
    const bytes = await boundedBytes(response.body, 64 * 1024 * 1024, signal);
    current();
    return new Response(bytes.length ? bytes : null, {
      status: response.status,
    });
  }
  async function json(path, options, authenticated = true) {
    const response = await request(origin + path, options, authenticated);
    if (!response.ok) throw fail(`GitLab API: HTTP ${response.status}`);
    try {
      return await response.json();
    } catch {
      throw fail("Invalid GitLab response.");
    }
  }
  async function connect() {
    await ready;
    if (state) throw fail(label("ui.browser-extension-hosts-gitlab.gitlab-auth-gitlab-already-connected"));
    const ticket = generation;
    const verifier = random(),
      csrf = random();
    const challenge = base64url(
      new Uint8Array(
        await crypto.subtle.digest(
          "SHA-256",
          new TextEncoder().encode(verifier),
        ),
      ),
    );
    const redirect = identity.getRedirectURL();
    const url = new URL(origin + "/oauth/authorize");
    url.search = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirect,
      response_type: "code",
      state: csrf,
      scope: "read_api",
      code_challenge: challenge,
      code_challenge_method: "S256",
    });
    if (ticket !== generation) throw fail(label("ui.browser-extension-hosts-gitlab.gitlab-auth-gitlab-sign-cancelled"));
    pending = { ticket };
    try {
      const callback = new URL(
        await identity.launchWebAuthFlow({ url: url.href, interactive: true }),
      );
      const expected = new URL(redirect);
      if (
        ticket !== generation ||
        callback.origin !== expected.origin ||
        callback.pathname !== expected.pathname ||
        callback.hash ||
        callback.searchParams.get("state") !== csrf ||
        !callback.searchParams.get("code") ||
        callback.searchParams.has("error")
      )
        throw fail(
          label("ui.browser-extension-hosts-gitlab.gitlab-auth-gitlab-sign-cancelled-redirect"),
        );
      const token = await json(
        "/oauth/token",
        {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            client_id: clientId,
            grant_type: "authorization_code",
            code: callback.searchParams.get("code"),
            redirect_uri: redirect,
            code_verifier: verifier,
          }).toString(),
        },
        false,
      );
      const retention = await getRetentionMs();
      if (ticket !== generation)
        throw fail(label("ui.browser-extension-hosts-gitlab.gitlab-auth-gitlab-sign-cancelled"));
      if (
        typeof token.access_token !== "string" ||
        !token.access_token ||
        token.token_type?.toLowerCase() !== "bearer" ||
        !Number.isFinite(token.expires_in) ||
        token.expires_in <= 0 ||
        token.scope !== "read_api" ||
        !Number.isFinite(retention) ||
        retention <= 0 ||
        retention > MAX_AGE
      )
        throw fail(
          label("ui.browser-extension-hosts-gitlab.gitlab-auth-gitlab-must-issue-expiring-token"),
        );
      state = {
        origin,
        clientId,
        token: token.access_token,
        issuedAt: now(),
        expires: now() + Math.min(token.expires_in * 1000, retention, MAX_AGE),
        approved: [],
        offered: [],
      };
      // Refresh tokens are deliberately discarded; no secret or token reaches the UI.
      const user = await json("/api/v4/user");
      if (ticket !== generation || !state)
        throw fail(label("ui.browser-extension-hosts-gitlab.gitlab-auth-gitlab-connection-ended"));
      state.login = String(user.username || "GitLab");
      await persist();
      return status();
    } catch (error) {
      if (ticket === generation) await disconnect();
      // Browser identity errors may contain callback URLs. Forward only the
      // errors this module raised itself and rate limits; replace the rest.
      if (own.has(error) || error.retryAt) throw error;
      throw fail(label("ui.browser-extension-hosts-gitlab.gitlab-auth-gitlab-sign-cancelled-not"));
    } finally {
      if (ticket === generation) pending = undefined;
    }
  }
  async function repositories() {
    await alive();
    const ticket = generation;
    const repos = new Set();
    for (let page = 1; page <= 1000; page++) {
      const rows = await json(
        `/api/v4/projects?membership=true&simple=true&per_page=100&page=${page}&order_by=id&sort=asc`,
      );
      if (!Array.isArray(rows))
        throw fail("Invalid GitLab project list.");
      for (const project of rows) {
        if (typeof project.path_with_namespace === "string")
          repos.add(safePath(project.path_with_namespace));
      }
      if (rows.length < 100) {
        if (ticket !== generation || !state)
          throw fail(label("ui.browser-extension-hosts-gitlab.gitlab-auth-gitlab-connection-ended"));
        state.offered = [...repos].sort();
        await persist();
        return state.offered;
      }
    }
    throw fail(label("ui.browser-extension-hosts-gitlab.gitlab-auth-gitlab-project-list-exceeds-100"));
  }
  async function approve(repo) {
    await alive();
    if (!state.offered.includes(repo))
      throw fail(label("ui.browser-extension-hosts-gitlab.gitlab-auth-project-not-available-gitlab"));
    state.approved = [...new Set([...state.approved, repo])];
    await persist();
    return status();
  }
  async function approveAll() {
    await repositories();
    await alive();
    state.approved = [...state.offered];
    await persist();
    return status();
  }
  async function revoke(repo) {
    await alive();
    generation++;
    controller.abort();
    controller = new AbortController();
    state.approved = state.approved.filter((value) => value !== repo);
    await persist();
    await onDisconnect();
    return status();
  }
  async function limitRetention(ms) {
    if (!Number.isFinite(ms) || ms <= 0 || ms > MAX_AGE)
      throw fail("Invalid sign-in retention.");
    await ready;
    if (state) {
      state.expires = Math.min(state.expires, state.issuedAt + ms);
      await persist();
    }
    return status();
  }
  const hasApproval = async (repo) => {
    await alive();
    return state.approved.includes(repo);
  };
  function repositoryFetcher(repo) {
    safePath(repo);
    return async (input, options = {}) => {
      if (!(await hasApproval(repo)))
        throw fail(label("ui.browser-extension-hosts-gitlab.gitlab-auth-grant-gitlab-project-session-first"));
      const url = new URL(input),
        prefix = `/api/v4/projects/${encodeURIComponent(repo)}`;
      const suffix = url.pathname.slice(prefix.length);
      if (
        url.origin !== origin ||
        !url.pathname.startsWith(prefix) ||
        url.hash ||
        url.username ||
        url.password ||
        (options.method && options.method !== "GET") ||
        !(
          suffix === "" ||
          /^\/repository\/(commits\/[^/]+|tree|files\/[^/]+\/raw|archive\.tar\.gz)$/.test(
            suffix,
          )
        )
      )
        throw fail("GitLab project request refused.");
      // Streamed, so the caller's limit stops an oversized body early
      // instead of after it was read whole.
      return request(url.href, { signal: options.signal }, true, { stream: true });
    };
  }
  return {
    status,
    disconnect,
    approve,
    approveAll,
    revoke,
    hasApproval,
    repositoryFetcher,
    limitRetention,
    connect: () => {
      if (!loginFlight) {
        const task = connect().finally(() => {
          if (loginFlight === task) loginFlight = undefined;
        });
        loginFlight = task;
      }
      return loginFlight;
    },
    repositories: () => {
      if (!listFlight) {
        const task = repositories().finally(() => {
          if (listFlight === task) listFlight = undefined;
        });
        listFlight = task;
      }
      return listFlight;
    },
  };
}
