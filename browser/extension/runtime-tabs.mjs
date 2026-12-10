const PREFIX = "atlas-runtime-owner:";
const ORIGIN = "http://127.0.0.1:4173";
function isRuntime(tab) {
  try {
    const url = new URL(tab.pendingUrl || tab.url);
    return (
      url.origin === ORIGIN &&
      url.pathname === "/" &&
      url.searchParams.has("session") &&
      url.searchParams.has("target")
    );
  } catch {
    return false;
  }
}
// Called inside the relay's serialized queue. One runtime belongs to one source
// tab: a reload reuses it, while concurrent repository tabs do not interrupt it.
export function runtimeTabs(api) {
  async function getOwned(id) {
    try {
      const tab = await api.tabs.get(id);
      return isRuntime(tab) ? tab : null;
    } catch {
      return null;
    }
  }
  return {
    async launch(source, url) {
      const key = PREFIX + source;
      const stored = await api.storage.session.get(null);
      let id = stored[key]?.tab;
      // Adopt a runtime tab already stored under another `atlas:` key.
      if (id === undefined)
        id = Object.entries(stored).find(
          ([name, state]) =>
            name.startsWith("atlas:") &&
            state.source === source &&
            Number.isInteger(state.runtime),
        )?.[1].runtime;
      let tab = Number.isInteger(id) ? await getOwned(id) : null;
      if (
        tab &&
        typeof api.tabs.hide === "function" &&
        (tab.active || tab.pinned)
      )
        tab = null;
      let created = false;
      if (tab) {
        try {
          tab = await api.tabs.update(tab.id, { url });
        } catch {
          tab = null;
        } // The user may close the tab between get and update.
      }
      if (!tab) {
        tab = await api.tabs.create({ url, active: false });
        created = true;
      }
      try {
        if (typeof api.tabs.hide === "function") {
          const hidden = await api.tabs.hide(tab.id);
          if (!hidden.includes(tab.id) && !(await api.tabs.get(tab.id)).hidden)
            throw new Error("Firefox could not hide the Atlas runtime tab");
        }
        await api.storage.session.set({ [key]: { tab: tab.id } });
      } catch (error) {
        if (created) await api.tabs.remove(tab.id).catch(() => {});
        throw error;
      }
      return tab;
    },
    async removed(id) {
      const stored = await api.storage.session.get(null);
      // Closing the repository also closes its owned runtime, unless the user
      // has navigated that tab elsewhere. Never close an unrelated page.
      const sourceKey = PREFIX + id;
      if (stored[sourceKey]) {
        const tab = await getOwned(stored[sourceKey].tab);
        await api.storage.session.remove(sourceKey);
        if (tab) await api.tabs.remove(tab.id).catch(() => {});
      }
      for (const [key, state] of Object.entries(stored)) {
        if (key.startsWith(PREFIX) && state.tab === id)
          await api.storage.session.remove(key);
      }
    },
  };
}
