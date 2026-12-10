/**
 * Record extensions: a record split into its main file `<id>.yaml` and
 * extension files `<id>.<suffix>.yaml` beside it. `.facetrc.yaml` says which
 * fields live in which extension; the corpus carries the extension files
 * verbatim under `recordExtensions`, keyed by the main record's path.
 */

import type { YamlValue } from "./yaml";

/** One extension file of a record, as the corpus delivered it. */
export type RecordExtensionFile = {
  suffix: string;
  /** The extension's own path, beside the main record: `<id>.<suffix>.yaml`. */
  path: string;
  raw: string;
};

/** The path of a record's extension file: `dir/<id>.yaml` → `dir/<id>.<suffix>.yaml`. */
export function extensionPath(mainPath: string, suffix: string): string {
  const stem = mainPath.endsWith(".yaml") ? mainPath.slice(0, -".yaml".length) : mainPath;
  return `${stem}.${suffix}.yaml`;
}

const isObject = (value: YamlValue | undefined): value is Record<string, YamlValue> =>
  value != null && typeof value === "object" && !Array.isArray(value);

/**
 * The effective `extensions` configuration of one registry: suffix → the
 * field paths that live in that extension. A path is a top-level record
 * property or `contract.scenarios.<property>`.
 */
export type ExtensionConfig = Record<string, string[]>;

const SCENARIO_FIELD = "contract.scenarios.";

/** Whether a configured path has one of the two supported forms. */
export function validExtensionField(field: unknown): field is string {
  if (typeof field !== "string") return false;
  const name = field.startsWith(SCENARIO_FIELD) ? field.slice(SCENARIO_FIELD.length) : field;
  return name !== "" && !name.includes(".");
}

/** A configuration together with what was wrong in `.facetrc.yaml`. */
export type ReadConfig = { config: ExtensionConfig; problems: string[] };

function asConfig(value: YamlValue | undefined, where: string): ReadConfig {
  const config: ExtensionConfig = {};
  const problems: string[] = [];
  if (value == null) return { config, problems };
  if (!isObject(value)) {
    problems.push(`${where} must map each suffix to a list of field paths`);
    return { config, problems };
  }
  for (const suffix of Object.keys(value).sort()) {
    const fields = value[suffix];
    if (!Array.isArray(fields)) {
      problems.push(`${where}.${suffix} must be a list of field paths`);
      continue;
    }
    const bad = fields.find((f) => !validExtensionField(f));
    if (bad !== undefined) {
      problems.push(
        `${where}.${suffix}: ${String(bad)} is not a top-level property or contract.scenarios.<property>`,
      );
      continue;
    }
    config[suffix] = fields as string[];
  }
  return { config, problems };
}

/**
 * Reads a registry's `extensions` from the parsed `.facetrc.yaml`: the
 * registry entry's own whenever the key is present (null or `{}` mean none),
 * which replaces the project default and is never merged with it; otherwise
 * the project's. A malformed entry is reported and left out; the valid
 * suffixes stay.
 */
export function readExtensionConfig(
  rc: Record<string, YamlValue>,
  registry: string | undefined,
): ReadConfig {
  const registries = rc.registries;
  const entry = isObject(registries) && registry ? registries[registry] : undefined;
  if (isObject(entry) && "extensions" in entry)
    return asConfig(entry.extensions, `registries.${registry}.extensions`);
  return asConfig(rc.extensions, "extensions");
}

/** The configuration alone (see `readExtensionConfig`). */
export function extensionConfig(
  rc: Record<string, YamlValue>,
  registry: string | undefined,
): ExtensionConfig {
  return readExtensionConfig(rc, registry).config;
}

/** Workspace products as the corpus names them, with their own configuration. */
export type ExtensionProduct = { name: string; extensions?: ExtensionConfig | null };

/**
 * The configuration that applies to a record path. In a workspace the merged
 * `.facetrc` declares none: each product carries its own, and the product
 * with the longest matching name owns the path.
 */
export function extensionConfigFor(
  path: string,
  rc: Record<string, YamlValue>,
  registry: string | undefined,
  products: readonly ExtensionProduct[] | undefined,
): ExtensionConfig {
  const product = (products ?? [])
    .filter((p) => path.startsWith(`${p.name}/`))
    .sort((a, b) => b.name.length - a.name.length)[0];
  if (product) return product.extensions ?? {};
  return extensionConfig(rc, registry);
}

/**
 * Merges one parsed extension document into a parsed record, in place,
 * copying only the field paths the configuration assigns to its suffix.
 *
 * A top-level path is copied as it is. `contract.scenarios.<prop>` is merged
 * into the record's scenario with the same `id`. When a path appears in both,
 * the main record's value stays. Anything else in the extension is ignored;
 * `extensionProblems` names it.
 */
export function mergeRecordExtension(
  doc: Record<string, YamlValue>,
  extension: Record<string, YamlValue>,
  fields: readonly string[],
): void {
  for (const field of fields) {
    if (!validExtensionField(field)) continue;
    if (field.startsWith(SCENARIO_FIELD)) {
      mergeScenarioField(doc, extension, field.slice(SCENARIO_FIELD.length));
      continue;
    }
    if (field in extension && !(field in doc)) doc[field] = extension[field];
  }
}

/** Keys of an extension file that describe the file, not the record. */
const OWN_KEYS = new Set(["schema_version", "extends"]);

/**
 * What one extension file does wrong against its main record (`main`, before
 * any extension was merged) and its configured `fields`: a configured path the
 * main record also carries, a field the configuration does not assign to this
 * extension, and a scenario id the main record does not declare. Each is
 * reported beside the record and not merged, as `facet lint` reports it
 * under the check `record-extensions`.
 */
export function extensionProblems(
  main: Record<string, YamlValue>,
  extension: Record<string, YamlValue>,
  suffix: string,
  fields: readonly string[],
): string[] {
  const problems: string[] = [];
  const top = new Set(fields.filter((f) => !f.startsWith(SCENARIO_FIELD)));
  const scenario = new Set(
    fields.filter((f) => f.startsWith(SCENARIO_FIELD)).map((f) => f.slice(SCENARIO_FIELD.length)),
  );
  const mainScenarios = new Map<string, Record<string, YamlValue>>();
  scenariosOf(main).forEach((s) => {
    if (isObject(s) && typeof s.id === "string") mainScenarios.set(s.id, s);
  });
  for (const field of top)
    if (field in main)
      problems.push(
        `${field} is configured into the "${suffix}" extension but the main record carries it too`,
      );
  for (const name of scenario)
    if ([...mainScenarios.values()].some((s) => name in s))
      problems.push(
        `${SCENARIO_FIELD}${name} is configured into the "${suffix}" extension but a scenario in the main record carries it too`,
      );
  for (const key of Object.keys(extension)) {
    if (OWN_KEYS.has(key) || top.has(key)) continue;
    if (key === "contract" && scenario.size > 0) continue;
    problems.push(`${key} is not configured for the "${suffix}" extension and is ignored`);
  }
  const contract = extension.contract;
  if (scenario.size > 0 && isObject(contract)) {
    for (const key of Object.keys(contract))
      if (key !== "scenarios")
        problems.push(
          `contract.${key} is not configured for the "${suffix}" extension and is ignored`,
        );
    scenariosOf(extension).forEach((s) => {
      if (!isObject(s)) return;
      const id = typeof s.id === "string" ? s.id : "";
      if (!mainScenarios.has(id))
        problems.push(`scenario ${id || "(no id)"} is not declared in the main record`);
      for (const key of Object.keys(s))
        if (key !== "id" && !scenario.has(key))
          problems.push(
            `${SCENARIO_FIELD}${key} is not configured for the "${suffix}" extension and is ignored`,
          );
    });
  }
  return problems;
}

const scenariosOf = (doc: Record<string, YamlValue>): YamlValue[] => {
  const contract = doc.contract;
  return isObject(contract) && Array.isArray(contract.scenarios) ? contract.scenarios : [];
};

function mergeScenarioField(
  doc: Record<string, YamlValue>,
  extension: Record<string, YamlValue>,
  name: string,
): void {
  const byId = new Map<string, Record<string, YamlValue>>();
  scenariosOf(doc).forEach((scenario) => {
    if (isObject(scenario) && typeof scenario.id === "string") byId.set(scenario.id, scenario);
  });
  scenariosOf(extension).forEach((incoming) => {
    if (!isObject(incoming) || typeof incoming.id !== "string" || !(name in incoming)) return;
    const target = byId.get(incoming.id);
    if (target && !(name in target)) target[name] = incoming[name];
  });
}

/**
 * The record's text as its files hold it: the main record, then each
 * extension as its own YAML document headed by its path. A record without
 * extensions is its main text, unchanged.
 */
export function recordText(
  mainPath: string,
  raw: string,
  extensions: readonly RecordExtensionFile[],
): string {
  if (extensions.length === 0) return raw;
  const parts = [`# ${mainPath}\n${raw.replace(/\n*$/, "\n")}`];
  extensions.forEach((e) => parts.push(`---\n# ${e.path}\n${e.raw.replace(/\n*$/, "\n")}`));
  return parts.join("");
}
