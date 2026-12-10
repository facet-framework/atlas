import { gitlabOrigin, hostPattern } from "../gitlab-origin.mjs";
import { label } from "../../labels.mjs";
const KEY = "facet-gitlab-instances";
const scriptID = (origin) =>
  "facet-gitlab-" +
  [...new TextEncoder().encode(origin)]
    .map((x) => x.toString(16).padStart(2, "0"))
    .join("");
export function gitlabInstances(api, onRemove = async () => {}) {
  async function list() {
    const data = (await api.storage.local.get(KEY))[KEY];
    return Array.isArray(data) ? data : [];
  }
  async function register(instance) {
    if (instance.origin === "https://gitlab.com") return;
    const id = scriptID(hostPattern(instance.origin));
    const old = await api.scripting.getRegisteredContentScripts({ ids: [id] });
    if (!old.length)
      await api.scripting.registerContentScripts([
        {
          id,
          matches: [hostPattern(instance.origin)],
          js: ["content.js"],
          runAt: "document_idle",
          persistAcrossSessions: true,
        },
      ]);
  }
  async function add(origin, clientId) {
    origin = gitlabOrigin(origin);
    if (
      typeof clientId !== "string" ||
      !/^[a-zA-Z0-9_-]{8,256}$/.test(clientId)
    )
      throw new Error(label("ui.browser-extension-hosts-gitlab.instances-enter-valid-gitlab-application-id"));
    if (!(await api.permissions.contains({ origins: [hostPattern(origin)] })))
      throw new Error(label("ui.browser-extension-hosts-gitlab.instances-browser-has-no-access-gitlab"));
    const instances = await list();
    if (instances.length >= 20 && !instances.some((i) => i.origin === origin))
      throw new Error(label("ui.browser-extension-hosts-gitlab.instances-most-20-gitlab-instances"));
    const existing = instances.find((i) => i.origin === origin);
    if (existing && existing.clientId !== clientId) await onRemove(origin);
    const instance = { origin, clientId };
    await api.storage.local.set({
      [KEY]: [...instances.filter((i) => i.origin !== origin), instance],
    });
    await register(instance);
    return list();
  }
  async function remove(origin) {
    origin = gitlabOrigin(origin);
    await onRemove(origin);
    await api.storage.local.set({
      [KEY]: (await list()).filter((i) => i.origin !== origin),
    });
    const pattern = hostPattern(origin);
    if (origin !== "https://gitlab.com" && !(await list()).some(i => hostPattern(i.origin) === pattern)) {
      const ids = [scriptID(pattern)];
      if ((await api.scripting.getRegisteredContentScripts({ ids })).length) await api.scripting.unregisterContentScripts({ ids });
      await api.permissions.remove({ origins: [pattern] });
    }

  }
  async function get(origin) {
    origin = gitlabOrigin(origin);
    const instance = (await list()).find((i) => i.origin === origin);
    if (
      !instance ||
      !(await api.permissions.contains({ origins: [hostPattern(origin)] }))
    )
      throw new Error(
        label("ui.browser-extension-hosts-gitlab.instances-add-gitlab-instance-extension"),
      );
    return instance;
  }
  async function restore() {
    for (const instance of await list()) {
      if (
        await api.permissions.contains({
          origins: [hostPattern(instance.origin)],
        })
      )
        await register(instance);
      else await onRemove(instance.origin);
    }
  }
  return { list, add, remove, get, restore };
}
