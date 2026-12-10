/** Shared coercion of unvalidated YAML values used by record normalization and registry aggregation. */

import type { YamlValue } from "./yaml";

export function asRecord(value: YamlValue | undefined): Record<string, YamlValue> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, YamlValue>)
    : {};
}

export function asArray<T>(value: YamlValue | undefined): T[] {
  return Array.isArray(value) ? (value as unknown as T[]) : [];
}

export function asString(value: YamlValue | undefined): string {
  return value == null ? "" : String(value);
}

/** Turn `quick-add` into `Quick add` without introducing a label absent from the identifier. */
export function humanize(segment: string): string {
  const s = String(segment ?? "")
    .replace(/[-_]/g, " ")
    .trim();
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

// @facet: registry/records/record-reading
// @facet-role: related
/** A declared display name (`label`): a non-empty string after trimming, else `null`. */
export function declaredLabel(value: YamlValue | undefined): string | null {
  const s = typeof value === "string" ? value.trim() : "";
  return s ? s : null;
}

/** What a reader sees where an id stood: the declared label, or the id itself. */
export function nameOf(item: { id: string; label?: string | null }): string {
  return item.label || item.id;
}
