/**
 * Load the corpus — `.facetrc.yaml` → index → records → model.
 * The flow matches the prototype: one pass, one model, one state.
 */

import { ENGLISH_TEXT, type FacetText } from "../component-text/text";
import { parseGlossary } from "./glossary";
import {
  extensionConfigFor,
  extensionPath,
  extensionProblems,
  mergeRecordExtension,
  readExtensionConfig,
  type ExtensionConfig,
  type ExtensionProduct,
  type RecordExtensionFile,
} from "./record-extensions";
import { buildModel } from "./model";
import { parseTaxonomy } from "./taxonomy";
import type { AtlasModel, Calibration, CorpusError, RawRecord, RepoScan } from "./types";
import { parseYaml, YamlError } from "./yaml";
import type { YamlValue } from "./yaml";

export type CorpusSource = {
  /** Contents of `.facetrc.yaml`. */
  facetrc: string;
  /** Contents of the record index (`facet-index.yaml`). */
  index: string;
  /** Path → YAML text of the main records. */
  records: Record<string, string>;
  /**
   * Main record path (as in `records`) → extension suffix → verbatim YAML of
   * `<id>.<suffix>.yaml`. Missing when no record has extensions.
   */
  recordExtensions?: Record<string, Record<string, string>>;
  /** Files in the records directory that are neither records nor declared extensions. */
  recordExtensionErrors?: { path: string; message: string }[];
  /** A combined workspace: its products, each with its own `extensions` configuration. */
  workspace?: { products?: ExtensionProduct[] };
  /** Host material from the repo scan. */
  scan?: RepoScan;
  /**
   * Contents of `taxonomy.yaml`, unparsed like the records. If the file is
   * missing, this field is missing — not an empty tree: "not declared" and
   * "declared, but empty" are opposite statements.
   */
  taxonomy?: string;
  /**
   * Contents of `glossary.yaml`, unparsed like the records. If the file is
   * missing, this field is missing — and the prose is rendered as before. A
   * project without a glossary has not failed to define something.
   */
  glossary?: string;
  /** The shape of the registry as computed by the engine (the specification). */
  calibration?: Calibration;
};

/**
 * Hardens the calibration delivered by the host against missing lists.
 *
 * The type claims arrays; an engine that serialises a nil slice sends `null`.
 * That is exactly what happened: a registry with fewer than five records
 * earns no reading, `readings` arrived as `null`, and Atlas's first render
 * pass called `readings.some(...)` — white page, no ErrorBoundary behind it,
 * and of all places on fresh projects.
 *
 * The engine delivers this as `[]`. The normalisation stays anyway: the
 * reader will run against older binaries, and a reader that blindly trusts
 * the host is just as far from a crash as before.
 */
function normaliseCalibration(value: Calibration | undefined): Calibration | null {
  if (!value) return null;
  return {
    ...value,
    metrics: Array.isArray(value.metrics) ? value.metrics : [],
    readings: Array.isArray(value.readings) ? value.readings : [],
  };
}

function asRecord(value: YamlValue): Record<string, YamlValue> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, YamlValue>)
    : {};
}

/**
 * Parses the whole corpus and builds the model.
 *
 * `.facetrc.yaml` and the record index are the prerequisite for everything
 * else — if either of them is broken, Atlas does not even know which records
 * should exist, and keeps throwing `YamlError` with a line number.
 *
 * A single record is something else: 782 readable records say nothing wrong
 * just because the 783rd does not close its YAML. Such a record is skipped
 * rather than discarding the whole model — the error lands in
 * `model.corpusErrors`, where the validation register shows it, instead of
 * blocking Atlas for the entire inventory.
 */
export function loadCorpus(source: CorpusSource): AtlasModel {
  const rc = asRecord(parseYaml(source.facetrc));
  const indexDoc = asRecord(parseYaml(source.index));
  const paths = Array.isArray(indexDoc.records) ? indexDoc.records.map(String) : [];

  const raws: RawRecord[] = [];
  const corpusErrors: CorpusError[] = (source.recordExtensionErrors ?? []).map((e) => ({
    path: e.path,
    message: e.message,
  }));
  const products = source.workspace?.products;
  // A malformed `extensions` entry is reported on .facetrc.yaml once; the host
  // may already have reported it.
  if (!products && !corpusErrors.some((e) => e.path === ".facetrc.yaml"))
    readExtensionConfig(rc, source.scan?.registry).problems.forEach((message) =>
      corpusErrors.push({ path: ".facetrc.yaml", message }),
    );
  paths.forEach((path) => {
    const raw = source.records[path];
    if (!raw) {
      // Missing from the inventory just like a record whose YAML does not
      // parse — both times the index holds a path for which `model.recs` has
      // nothing. Without this entry the empty `model.corpusErrors` list would
      // claim "every file in the index was readable", although there was no
      // file at all.
      corpusErrors.push({
        path,
        message: ENGLISH_TEXT.t("core.corpus.missingFile"),
        key: "core.corpus.missingFile",
      });
      return;
    }
    try {
      const doc = asRecord(parseYaml(raw));
      const config = extensionConfigFor(path, rc, source.scan?.registry, products);
      const extensions = readExtensions(
        path,
        source.recordExtensions?.[path],
        config,
        doc,
        corpusErrors,
      );
      raws.push({ path, raw, doc, extensions });
    } catch (error) {
      // A `YamlError` is a broken record — the case this skip is meant for.
      // Anything else (a programming error in the parser itself, a stack
      // overflow) is not a finding about the record but a bug in `parseYaml`
      // — it should be loud, not vanish as "record broken" in the validation
      // list.
      if (!(error instanceof YamlError)) throw error;
      // `YamlError` appends the line itself — cut off once here so that
      // `CorpusError.line` carries it separately instead of repeating it in
      // the text. `key` and `params` let a surface show it in its language
      // (`corpusErrorText`).
      const line = error.line;
      const message = error.message.replace(/ \(line \d+\)$/, "");
      corpusErrors.push({ path, message, line, key: error.key, params: error.params });
    }
  });

  return buildModel(
    rc,
    paths,
    raws,
    source.scan ?? {},
    corpusErrors,
    parseTaxonomy(source.taxonomy),
    normaliseCalibration(source.calibration),
    parseGlossary(source.glossary),
  );
}

/**
 * Parses a record's extension files and merges them into its document, in
 * suffix order. A broken extension is reported under its own path and left
 * out; the main record still loads.
 */
function readExtensions(
  path: string,
  bySuffix: Record<string, string> | undefined,
  config: ExtensionConfig,
  doc: Record<string, YamlValue>,
  corpusErrors: CorpusError[],
): RecordExtensionFile[] {
  if (!bySuffix) return [];
  const files: RecordExtensionFile[] = [];
  // Checks compare against the main record as its own file holds it.
  const main = JSON.parse(JSON.stringify(doc)) as Record<string, YamlValue>;
  Object.keys(bySuffix)
    .sort()
    .forEach((suffix) => {
      const raw = bySuffix[suffix];
      if (typeof raw !== "string") return;
      const file = extensionPath(path, suffix);
      if (!(suffix in config)) {
        corpusErrors.push({
          path: file,
          message: `not a record: the extension suffix "${suffix}" is not declared under extensions in .facetrc.yaml`,
        });
        return;
      }
      try {
        const extension = asRecord(parseYaml(raw));
        extensionProblems(main, extension, suffix, config[suffix]).forEach((message) =>
          corpusErrors.push({ path: file, message }),
        );
        mergeRecordExtension(doc, extension, config[suffix]);
        files.push({ suffix, path: file, raw });
      } catch (error) {
        if (!(error instanceof YamlError)) throw error;
        const message = error.message.replace(/ \(line \d+\)$/, "");
        corpusErrors.push({
          path: file,
          message,
          line: error.line,
          key: error.key,
          params: error.params,
        });
      }
    });
  return files;
}

/**
 * The message of a skipped record in the language of `text`. `message` itself
 * is English; an error without a key keeps it.
 */
export function corpusErrorText(error: CorpusError, text: FacetText = ENGLISH_TEXT): string {
  return error.key ? text.t(error.key, error.params) : error.message;
}
