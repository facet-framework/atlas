/** Versioned migration of what Atlas keeps in the browser. Each step rewrites
 * the stored choices of an older version into the shape the current reader
 * reads, so a reader keeps their choices across a release instead of falling
 * back to the defaults field by field. The version is stored under its own key;
 * a browser without it holds version 1. */

import { PREFERENCES_KEY } from "./preferences";

export const THEME_KEY = "facet.atlas.theme";
export const STATE_VERSION_KEY = "facet.atlas.state-version";
export const STATE_VERSION = 2;

type Store = Pick<Storage, "getItem" | "setItem">;
type Stored = Record<string, unknown>;

/** Rewrite one JSON object under `key`; anything that is not an object stays as it is. */
function rewrite(s: Store, key: string, step: (value: Stored) => Stored) {
  const raw = s.getItem(key);
  if (!raw) return;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return;
  s.setItem(key, JSON.stringify(step(parsed as Stored)));
}

/** The steps, by the version they lead to. */
const STEPS: Record<number, (s: Store) => void> = {
  /** The design system draws one palette in two modes and has one density. A
   * stored Paper palette becomes FACET in the same mode, still following the
   * system if it did; the stored density is dropped. */
  2: (s) => {
    rewrite(s, THEME_KEY, (theme) =>
      theme.theme === "paper" ? { ...theme, theme: "facet" } : theme,
    );
    rewrite(s, PREFERENCES_KEY, (prefs) => {
      const next = { ...prefs };
      delete next.density;
      return next;
    });
  },
};

function storage(): Store | undefined {
  try {
    return typeof window === "undefined" ? undefined : window.localStorage;
  } catch {
    return undefined;
  }
}

/** The stored version: 1 when none is stored or it cannot be read. */
export function storedVersion(s: Pick<Storage, "getItem">): number {
  const n = Number(s.getItem(STATE_VERSION_KEY));
  return Number.isInteger(n) && n >= 1 ? n : 1;
}

/** Bring the stored state to `STATE_VERSION` and return the version it holds
 * afterwards. A browser that refuses storage keeps what it has; a state from a
 * newer reader is left alone. */
export function migrateStoredState(s: Store | undefined = storage()): number {
  if (!s) return STATE_VERSION;
  try {
    let version = storedVersion(s);
    while (version < STATE_VERSION) {
      version += 1;
      STEPS[version]?.(s);
      s.setItem(STATE_VERSION_KEY, String(version));
    }
    return version;
  } catch {
    return STATE_VERSION;
  }
}
