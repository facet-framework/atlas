/**
 * The wiki's `atlas:` grammar as the editor reads and writes it, without an
 * editor: references in links, and the two block forms the editor keeps as
 * blocks of its own.
 *
 * References are plain markdown links, so any markdown tool keeps them, and the
 * editor draws them as chips. The kinds and their resolution are
 * `wiki/citations.ts` (`REF_KINDS`, `resolveRef`); this file only splits and
 * builds the addresses:
 *
 *   [label](atlas:wiki/<path>)                    a wiki page, by its address without `wiki:`
 *   [label](atlas:record/<id>)                    a FACET record
 *   [label](atlas:promise/<record-id>#<scenario>) one scenario of a record
 *   [label](atlas:term/<term>)                    a glossary term, URI-encoded
 *
 * The legacy kinds of the German wiki (`internal/wiki/locales/de.json`) are
 * read; new links are written with the English kinds. `anchor`, `file`, `contents` and `role` stay
 * ordinary links in the editor and are written back as they were.
 *
 * Two block forms extend plain markdown:
 *
 *   > [!NOTE] / > [!WARNING]          a callout (GitHub's alert syntax)
 *   ```atlas                          an embed: the plugin's fenced YAML selector
 *   component: ScenarioLedger         block, kept verbatim, whatever it selects
 *   record: <record id>
 *   ```
 *
 * @facet: customization/documents/wiki-plugin
 * @facet-role: related
 */

import { LEGACY_EMBED_KEYS, LEGACY_REF_KINDS } from "../wiki/citations";

export const ATLAS_SCHEME = "atlas:";
/** The language of the plugin's embed fence. */
export const EMBED_FENCE = "atlas";
/** The embed component that lists a record's scenarios. */
export const SCENARIO_COMPONENT = "ScenarioLedger";

/* References ----------------------------------------------------------------------- */

export type AtlasRef =
  | { kind: "wiki"; path: string }
  | { kind: "record"; id: string }
  | { kind: "promise"; record: string; scenario: string }
  | { kind: "term"; term: string };

export function hrefOf(ref: AtlasRef): string {
  switch (ref.kind) {
    case "wiki":
      return `${ATLAS_SCHEME}wiki/${ref.path}`;
    case "record":
      return `${ATLAS_SCHEME}record/${ref.id}`;
    case "promise":
      return `${ATLAS_SCHEME}promise/${ref.record}#${ref.scenario}`;
    case "term":
      return `${ATLAS_SCHEME}term/${encodeURIComponent(ref.term)}`;
  }
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** The reference an href names, or null for any other link. */
export function refOf(href: string): AtlasRef | null {
  if (!/^atlas:/i.test(href)) return null;
  const rest = href.slice(ATLAS_SCHEME.length);
  const slash = rest.indexOf("/");
  if (slash <= 0) return null;
  const raw = rest.slice(0, slash);
  const kind = Object.hasOwn(LEGACY_REF_KINDS, raw)
    ? LEGACY_REF_KINDS[raw]
    : raw;
  const target = rest.slice(slash + 1);
  if (!target) return null;
  switch (kind) {
    case "wiki":
      return { kind: "wiki", path: target };
    case "record":
      return { kind: "record", id: target };
    case "promise": {
      const hash = target.indexOf("#");
      if (hash <= 0 || hash === target.length - 1) return null;
      return {
        kind: "promise",
        record: target.slice(0, hash),
        scenario: target.slice(hash + 1),
      };
    }
    case "term":
      return { kind: "term", term: safeDecode(target) };
    default:
      return null;
  }
}

/** The fence body of an embed that lists a record's scenarios, as the editor inserts it. */
export function embedFenceOf(record: string): string {
  return `component: ${SCENARIO_COMPONENT}\nrecord: ${record}`;
}

/* Markdown for the editor ------------------------------------------------------------ */

const FENCE = /^(\s*)(`{3,}|~{3,})\s*([\w-]*)/;
const ALERT = /^\[!(NOTE|INFO|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(.*)$/i;

/**
 * A page's markdown cut where the editor has blocks of its own: callouts and
 * scenario embeds. Everything else stays markdown for the editor's own parser.
 */
export type MarkdownSegment =
  | { kind: "markdown"; text: string }
  | { kind: "callout"; tone: "info" | "warn"; text: string }
  /** An `atlas` fence, its YAML verbatim. */
  | { kind: "embed"; yaml: string };

export function splitMarkdown(markdown: string): MarkdownSegment[] {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const segments: MarkdownSegment[] = [];
  let plainLines: string[] = [];
  const flush = () => {
    const text = plainLines.join("\n").trim();
    if (text) segments.push({ kind: "markdown", text });
    plainLines = [];
  };
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const fence = FENCE.exec(line);
    if (fence) {
      const body: string[] = [];
      let j = i + 1;
      while (j < lines.length && !lines[j].trim().startsWith(fence[2])) {
        body.push(lines[j]);
        j++;
      }
      if (fence[3] === EMBED_FENCE) {
        flush();
        segments.push({ kind: "embed", yaml: body.join("\n") });
      } else plainLines.push(...lines.slice(i, j + 1));
      i = j + 1;
      continue;
    }
    if (/^\s*>/.test(line)) {
      const quoted: string[] = [];
      let j = i;
      while (j < lines.length && /^\s*>/.test(lines[j])) {
        quoted.push(lines[j].replace(/^\s*>\s?/, ""));
        j++;
      }
      const alert = ALERT.exec(quoted[0]?.trim() ?? "");
      if (alert) {
        flush();
        segments.push({
          kind: "callout",
          tone: /WARNING|CAUTION|IMPORTANT/i.test(alert[1]) ? "warn" : "info",
          text: [alert[2], ...quoted.slice(1)]
            .map((part) => part.trim())
            .filter(Boolean)
            .join(" "),
        });
      } else plainLines.push(...lines.slice(i, j));
      i = j;
      continue;
    }
    plainLines.push(line);
    i++;
  }
  flush();
  return segments;
}

/** A callout as markdown, from its inline markdown. */
export function calloutToMarkdown(
  tone: "info" | "warn",
  inline: string,
): string {
  return `> [!${tone === "warn" ? "WARNING" : "NOTE"}]\n> ${inline.replace(/\n/g, " ")}`;
}

/** An `atlas` fence as markdown, its YAML as it was. */
export function embedToMarkdown(yaml: string): string {
  return `\`\`\`${EMBED_FENCE}\n${yaml.replace(/\n+$/, "")}\n\`\`\``;
}

/** The record an `atlas` fence's `record:` selector names, legacy key included. */
export function embedRecordOf(yaml: string): string | null {
  for (const line of yaml.split("\n")) {
    const match = /^\s*([\w-]+)\s*:\s*(.*?)\s*$/.exec(line);
    if (!match) continue;
    const key = Object.hasOwn(LEGACY_EMBED_KEYS, match[1])
      ? LEGACY_EMBED_KEYS[match[1]]
      : match[1];
    if (key === "record") return match[2].replace(/^["']|["']$/g, "") || null;
  }
  return null;
}
