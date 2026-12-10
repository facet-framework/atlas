import de from "./locales/de.js";
import en from "./locales/en.js";

/** Localize labels and known diagnostics. Source messages are the fallback. */
export function word(text) {
  const locale = globalThis.document?.documentElement.lang.startsWith("de")
    ? de
    : en;
  return Object.hasOwn(locale, text) ? locale[text] : text;
}
export const panel = {
  background: "var(--t-bg-surface, white)",
  borderRadius: 12,
  padding: 20,
  minWidth: 0,
};
export const cell = {
  padding: "10px 16px",
  textAlign: "left",
  borderBottom: "1px solid var(--t-border-default)",
  whiteSpace: "nowrap",
};
export const control = {
  padding: "9px 12px",
  marginLeft: 8,
  border: "1px solid var(--t-border-strong)",
  borderRadius: 8,
  background: "var(--t-bg-surface, white)",
  color: "inherit",
  maxWidth: "100%",
};
export const action = {
  padding: "10px 16px",
  borderRadius: 8,
  background: "var(--t-intent-signal)",
  color: "var(--t-fg-on-fill, white)",
  justifySelf: "start",
  cursor: "pointer",
};
