/**
 * The two layouts a reader can choose, where the choice is kept, and the tones
 * both layouts give a page's status and a record's lifecycle.
 *
 * The choice is kept in the browser's storage under the plugin's own key, the
 * way the reader's other choices are kept, and every surface that shows it (the
 * Layout menu in the wiki bar, the wiki's settings page, another tab) reads the
 * same value.
 *
 * @facet: customization/documents/wiki-plugin
 * @facet-role: primary
 */

import { useSyncExternalStore } from "react";
import type { Tone } from "@facet-tools/ui";
import type { PageStatus } from "./view";

export type WikiTheme = "book" | "panes";

export const THEMES: readonly WikiTheme[] = ["book", "panes"];

/** Where the reader's layout choice is kept. */
export const THEME_STORAGE_KEY = "facet.atlas.plugin.wiki.layout";

/** The layout a reader starts with. */
export const DEFAULT_THEME: WikiTheme = "book";

const listeners = new Set<() => void>();

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** The stored layout, or the default when none is stored or the value is unknown. */
export function readTheme(
  store: Pick<Storage, "getItem"> | null = storage(),
): WikiTheme {
  try {
    const value = store?.getItem(THEME_STORAGE_KEY);
    return THEMES.includes(value as WikiTheme)
      ? (value as WikiTheme)
      : DEFAULT_THEME;
  } catch {
    return DEFAULT_THEME;
  }
}

/** Stores a layout and tells every surface in this tab. */
export function writeTheme(
  theme: WikiTheme,
  store: Pick<Storage, "setItem"> | null = storage(),
): void {
  try {
    if (!store) throw new Error("no storage");
    store.setItem(THEME_STORAGE_KEY, theme);
    memory = null;
  } catch {
    // A browser that refuses storage keeps the choice for this visit only.
    memory = theme;
  }
  listeners.forEach((fn) => fn());
}

/** The choice of this visit when storage refuses it. */
let memory: WikiTheme | null = null;

function subscribe(fn: () => void) {
  listeners.add(fn);
  const onStorage = (event: StorageEvent) => {
    if (event.key === THEME_STORAGE_KEY) {
      memory = null;
      fn();
    }
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(fn);
    window.removeEventListener("storage", onStorage);
  };
}

/** The reader's layout, kept current across the bar, the settings page and other tabs. */
export function useTheme(): [WikiTheme, (theme: WikiTheme) => void] {
  const theme = useSyncExternalStore(
    subscribe,
    () => {
      return memory ?? readTheme();
    },
    () => DEFAULT_THEME,
  );
  return [theme, writeTheme];
}

/** The tone of a page's status; `unknown` stays neutral, never a flattering one. */
export const STATUS_TONE: Record<PageStatus, Tone> = {
  draft: "plan",
  maintained: "ok",
  reviewed: "ok",
  outdated: "warn",
  unknown: "neutral",
};

/** Statuses a list marks; a maintained or reviewed page needs no mark. */
export const marked = (status: PageStatus) =>
  status !== "maintained" && status !== "reviewed";

/** The tone of a record's lifecycle; a lifecycle Atlas does not know stays neutral. */
export function lifecycleTone(lifecycle: string): Tone {
  switch (lifecycle) {
    case "active":
      return "ok";
    case "planned":
      return "plan";
    case "deprecated":
    case "superseded":
      return "warn";
    default:
      return "neutral";
  }
}
