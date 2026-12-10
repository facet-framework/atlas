// @facet: workspace/hosting/browser-extension
// @facet-role: related
import { gitlabInstances } from "./instances.mjs";
import { gitlabAuth } from "./gitlab-auth.mjs";
import { gitlabAccess } from "./gitlab-access.mjs";
import { gitlabOrigin } from "../gitlab-origin.mjs";
export function gitlabService(api, session, settings, clearPrivate) {
  const clients = new Map();
  const instances = gitlabInstances(api, async (origin) => {
    const config = (await instances.list()).find((i) => i.origin === origin);
    if (config) await client(config).disconnect();
    clients.delete(origin);
  });
  function client(config) {
    if (!clients.has(config.origin))
      clients.set(
        config.origin,
        gitlabAuth({
          ...config,
          identity: api.identity,
          session,
          getRetentionMs: async () =>
            (await settings.get()).retentionMinutes * 60000,
          onDisconnect: () => clearPrivate("gitlab", config.origin),
        }),
      );
    return clients.get(config.origin);
  }
  async function get(origin) {
    return client(await instances.get(origin));
  }
  async function sync() {
    const states = [];
    for (const config of await instances.list()) {
      try {
        states.push({
          ...config,
          ...(await (await get(config.origin)).status()),
        });
      } catch {
        states.push({
          ...config,
          connected: false,
          approved: [],
          permissionMissing: true,
        });
      }
    }
    const expiries = states.filter((s) => s.connected).map((s) => s.expiresAt);
    if (expiries.length)
      await api.alarms.create("facet-gitlab-expiry", {
        when: Math.min(...expiries),
      });
    else await api.alarms.clear("facet-gitlab-expiry");
    return { instances: states, redirectUri: api.identity.getRedirectURL() };
  }
  async function account(message) {
    const action = message.action.slice("gitlab-".length);
    if (action === "list") return sync();
    if (action === "add") {
      await instances.add(message.origin, message.clientId);
      return sync();
    }
    if (action === "remove") {
      await instances.remove(message.origin);
      return sync();
    }
    const auth = await get(message.origin);
    try {
      switch (action) {
        case "connect":
          return await auth.connect();
        case "disconnect":
          await auth.disconnect();
          return auth.status();
        case "repositories":
          return { repositories: await auth.repositories() };
        case "approve":
          return await auth.approve(message.repo);
        case "approve-all":
          return await auth.approveAll();
        case "revoke":
          return await auth.revoke(message.repo);
        default:
          throw new Error("Unknown GitLab account action");
      }
    } finally {
      await sync();
    }
  }
  async function access(target) {
    const origin = gitlabOrigin(target.origin || "https://gitlab.com");
    let auth;
    if (
      origin !== "https://gitlab.com" ||
      (await instances.list()).some((i) => i.origin === origin)
    )
      auth = await get(origin);
    return gitlabAccess(target, auth);
  }
  return {
    account,
    access,
    sync,
    get,
    async restore() {
      await instances.restore();
      return sync();
    },
    async limitRetention(ms) {
      for (const config of await instances.list())
        await client(config).limitRetention(ms);
      await sync();
    },
  };
}
