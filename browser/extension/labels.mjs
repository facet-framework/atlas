// The extension's visible labels come from the Atlas catalogue, the same files
// the reader uses. Extension builds keep only the browser areas of each
// catalogue (see scripts/build.mjs); the reader bundle keeps all of it.
// @facet: workspace/hosting/browser-extension
// @facet-role: related
import en from "../../frontend/src/i18n/locales/en.json" with { type: "json" };
import de from "../../frontend/src/i18n/locales/de.json" with { type: "json" };

const catalogues = { en, de };
// The reader stores the reader's language choice under this name. Extension
// pages share the reader's origin and follow that choice; content scripts and
// the background worker follow the browser's language preferences.
const STORAGE_LANGUAGE = "facet-atlas-language";

function savedLanguage() {
  try {
    if (!/-extension:$/.test(globalThis.location?.protocol ?? "")) return null;
    return globalThis.localStorage?.getItem(STORAGE_LANGUAGE) ?? null;
  } catch {
    return null;
  }
}

/** The built-in language for a saved choice and ordered browser preferences. */
export function labelLanguage(
  saved = savedLanguage(),
  preferred = globalThis.navigator?.languages ?? [],
) {
  const available = Object.keys(catalogues);
  if (saved && available.includes(saved)) return saved;
  for (const preference of preferred) {
    const base = String(preference).toLowerCase().split("-")[0];
    if (available.includes(base)) return base;
  }
  return "en";
}

function lookup(catalogue, key) {
  let node = catalogue;
  for (const part of key.split(".")) node = node?.[part];
  return typeof node === "string" ? node : undefined;
}

/**
 * The label for `key` in `language`, with `{{name}}` placeholders filled from
 * `values`. A numeric `count` selects the `-one`/`-other` form. A key missing
 * from the language falls back to English, and a key missing from English is
 * returned as is, so a broken key stays visible instead of rendering blank.
 */
export function label(key, values = {}, language = labelLanguage()) {
  const chosen = catalogues[language] ?? en;
  let resolved = key;
  if (typeof values.count === "number") {
    const form = new Intl.PluralRules(language).select(values.count);
    const plural = `${key}-${form === "one" ? "one" : "other"}`;
    if (lookup(chosen, plural) ?? lookup(en, plural)) resolved = plural;
  }
  const text = lookup(chosen, resolved) ?? lookup(en, resolved) ?? key;
  return text.replace(/\{\{(\w+)\}\}/g, (match, name) =>
    name in values ? String(values[name]) : match,
  );
}

