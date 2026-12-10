/** The versioned migration of what Atlas keeps in the browser. */

import { PREFERENCES_KEY, readPreferences } from "./preferences";
import {
  migrateStoredState,
  STATE_VERSION,
  STATE_VERSION_KEY,
  storedVersion,
  THEME_KEY,
} from "./storedState";
import { loadTheme } from "./useAtlas";

/** A storage over a plain map, so a test sees every value as written. */
function memory(entries: Record<string, string> = {}) {
  const map = new Map(Object.entries(entries));
  return {
    map,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
  };
}

describe("the stored-state migration", () => {
  it("reads a browser without a version as version 1", () => {
    expect(storedVersion(memory())).toBe(1);
    expect(storedVersion(memory({ [STATE_VERSION_KEY]: "x" }))).toBe(1);
    expect(storedVersion(memory({ [STATE_VERSION_KEY]: "2" }))).toBe(2);
  });

  it("turns a stored Paper palette into FACET in the same mode and keeps following the system", () => {
    const s = memory({
      [THEME_KEY]: JSON.stringify({ theme: "paper", mode: "light" }),
    });
    expect(migrateStoredState(s)).toBe(STATE_VERSION);
    expect(JSON.parse(s.map.get(THEME_KEY)!)).toEqual({ theme: "facet", mode: "light" });
    expect(loadTheme(s, false)).toEqual({ theme: "facet", mode: "light" });

    const following = memory({
      [THEME_KEY]: JSON.stringify({ theme: "paper", mode: "dark", system: true }),
    });
    migrateStoredState(following);
    expect(JSON.parse(following.map.get(THEME_KEY)!)).toEqual({
      theme: "facet",
      mode: "dark",
      system: true,
    });
  });

  it("drops the stored density and keeps every other choice", () => {
    const s = memory({
      [PREFERENCES_KEY]: JSON.stringify({
        density: "compact",
        motion: "reduced",
        historyLimit: 50,
      }),
    });
    migrateStoredState(s);
    const stored = JSON.parse(s.map.get(PREFERENCES_KEY)!);
    expect(stored).toEqual({ motion: "reduced", historyLimit: 50 });
    expect(readPreferences(s)).toMatchObject({ motion: "reduced", historyLimit: 50 });
  });

  it("leaves a plugin's theme and the FACET palette as they are", () => {
    for (const theme of ["facet", "probe:ocean"]) {
      const value = JSON.stringify({ theme, mode: "light" });
      const s = memory({ [THEME_KEY]: value });
      migrateStoredState(s);
      expect(s.map.get(THEME_KEY)).toBe(value);
    }
  });

  it("stores the version and runs each step once", () => {
    const s = memory({ [THEME_KEY]: JSON.stringify({ theme: "paper", mode: "dark" }) });
    migrateStoredState(s);
    expect(s.map.get(STATE_VERSION_KEY)).toBe(String(STATE_VERSION));
    // A Paper value written after the migration is not the migration's to touch again.
    const later = JSON.stringify({ theme: "paper", mode: "dark" });
    s.setItem(THEME_KEY, later);
    migrateStoredState(s);
    expect(s.map.get(THEME_KEY)).toBe(later);
  });

  it("leaves a state from a newer reader and unreadable values alone", () => {
    const newer = memory({
      [STATE_VERSION_KEY]: String(STATE_VERSION + 1),
      [THEME_KEY]: JSON.stringify({ theme: "paper", mode: "dark" }),
    });
    expect(migrateStoredState(newer)).toBe(STATE_VERSION + 1);
    expect(JSON.parse(newer.map.get(THEME_KEY)!).theme).toBe("paper");

    const broken = memory({ [THEME_KEY]: "{", [PREFERENCES_KEY]: "[1]" });
    migrateStoredState(broken);
    expect(broken.map.get(THEME_KEY)).toBe("{");
    expect(broken.map.get(PREFERENCES_KEY)).toBe("[1]");
  });

  it("does nothing without storage, and survives a storage that refuses writes", () => {
    expect(migrateStoredState(undefined)).toBe(STATE_VERSION);
    const refusing = {
      getItem: () => JSON.stringify({ theme: "paper", mode: "dark" }),
      setItem: () => {
        throw new Error("quota");
      },
    };
    expect(() => migrateStoredState(refusing)).not.toThrow();
  });
});
