import test from "node:test";
import assert from "node:assert/strict";
import { runtimeTabs } from "../extension/runtime-tabs.mjs";
function fixture({ firefox = false, hideFails = false } = {}) {
  const stored = {},
    tabs = new Map(),
    calls = { create: 0, update: 0, hide: 0, remove: [] };
  let next = 30;
  const api = {
    storage: {
      session: {
        async get(key) {
          return structuredClone(
            key === null ? stored : { [key]: stored[key] },
          );
        },
        async set(value) {
          Object.assign(stored, structuredClone(value));
        },
        async remove(key) {
          delete stored[key];
        },
      },
    },
    tabs: {
      async create(properties) {
        calls.create++;
        const tab = { id: next++, ...properties };
        tabs.set(tab.id, tab);
        return { ...tab };
      },
      async get(id) {
        if (!tabs.has(id)) throw new Error("Closed tab");
        return { ...tabs.get(id) };
      },
      async update(id, properties) {
        if (!tabs.has(id)) throw new Error("Closed tab");
        calls.update++;
        Object.assign(tabs.get(id), properties);
        return { ...tabs.get(id) };
      },
      async remove(id) {
        calls.remove.push(id);
        tabs.delete(id);
      },
    },
  };
  if (firefox)
    api.tabs.hide = async (id) => {
      calls.hide++;
      if (hideFails) throw new Error("Hide permission denied");
      tabs.get(id).hidden = true;
      return [id];
    };
  return { api, tabs, stored, calls, manager: runtimeTabs(api) };
}
const url = (session) =>
  `http://127.0.0.1:4173/?session=${session}&target=repository`;
test("Reload reuses the existing runtime and keeps it hidden in Firefox", async () => {
  const f = fixture({ firefox: true });
  const first = await f.manager.launch(7, url("first"));
  const second = await f.manager.launch(7, url("second"));
  assert.equal(second.id, first.id);
  assert.equal(f.calls.create, 1);
  assert.equal(f.calls.update, 1);
  assert.equal(f.tabs.get(first.id).hidden, true);
  assert.equal(f.tabs.get(first.id).url, url("second"));
});
test("Ownership survives background restart and stop/start of the reader", async () => {
  const f = fixture();
  const first = await f.manager.launch(7, url("first"));
  const restarted = runtimeTabs(f.api);
  const second = await restarted.launch(7, url("second"));
  assert.equal(first.id, second.id);
  assert.equal(f.calls.create, 1);
});
test("Concurrent repository tabs keep separate runtimes", async () => {
  const f = fixture();
  const first = await f.manager.launch(7, url("first"));
  const second = await f.manager.launch(8, url("second"));
  assert.notEqual(first.id, second.id);
  assert.equal(f.tabs.get(first.id).url, url("first"));
});
test("Closed runtimes are replaced; navigated user tabs are neither overwritten nor closed", async () => {
  const f = fixture();
  const first = await f.manager.launch(7, url("first"));
  f.tabs.delete(first.id);
  const second = await f.manager.launch(7, url("second"));
  assert.notEqual(first.id, second.id);
  f.tabs.get(second.id).url = "https://example.org/";
  const third = await f.manager.launch(7, url("third"));
  assert.notEqual(second.id, third.id);
  await f.manager.removed(7);
  assert.equal(f.tabs.has(third.id), false);
  assert.equal(f.tabs.get(second.id).url, "https://example.org/");
});
test("Source closure leaves an owned tab alone after the user navigates elsewhere", async () => {
  const f = fixture();
  const tab = await f.manager.launch(7, url("first"));
  f.tabs.get(tab.id).url = "http://127.0.0.1:3000/";
  await f.manager.removed(7);
  assert.equal(f.tabs.has(tab.id), true);
});
test("Existing session from older versions can be adopted", async () => {
  const f = fixture();
  f.tabs.set(21, { id: 21, url: url("old") });
  f.stored["atlas:old"] = { source: 7, runtime: 21 };
  const tab = await f.manager.launch(7, url("new"));
  assert.equal(tab.id, 21);
  assert.equal(f.calls.create, 0);
});
test("A failed hide is reported and the newly created tab is cleaned up", async () => {
  const f = fixture({ firefox: true, hideFails: true });
  await assert.rejects(f.manager.launch(7, url("first")), /Hide permission/);
  assert.equal(f.tabs.size, 0);
});
