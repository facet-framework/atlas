/**
 * The `atlas:` grammar the editor reads and writes: references round-trip to the
 * same href, legacy German kinds and selectors are read, and the two block forms
 * of the wiki are cut out of the markdown with their text intact.
 */

import legacy from "../../internal/wiki/locales/de.json";
import {
  calloutToMarkdown,
  embedFenceOf,
  embedRecordOf,
  embedToMarkdown,
  hrefOf,
  refOf,
  splitMarkdown,
  type AtlasRef,
} from "./markdown";

/** An embed written with the legacy selector keys of the German wiki. */
const LEGACY_YAML_LINES = [
  `${legacy.selectors.component}: ScenarioLedger`,
  `${legacy.selectors.promise}: tasks/create/quick-add`,
];
const LEGACY_YAML = LEGACY_YAML_LINES.join("\n");

describe("references", () => {
  const refs: [string, AtlasRef][] = [
    ["atlas:wiki/guide/start", { kind: "wiki", path: "guide/start" }],
    [
      "atlas:record/tasks/create/quick-add",
      { kind: "record", id: "tasks/create/quick-add" },
    ],
    [
      "atlas:promise/tasks/create/quick-add#task-added",
      {
        kind: "promise",
        record: "tasks/create/quick-add",
        scenario: "task-added",
      },
    ],
    ["atlas:term/Due%20date", { kind: "term", term: "Due date" }],
  ];

  it.each(refs)("reads %s and writes it back unchanged", (href, ref) => {
    expect(refOf(href)).toEqual(ref);
    expect(hrefOf(ref)).toBe(href);
  });

  it("reads the legacy German kinds and writes the English ones", () => {
    const { promise: promiseKind, term: termKind } = legacy.references;
    const promise = refOf(
      `atlas:${promiseKind}/tasks/create/quick-add#task-added`,
    );
    expect(promise).toEqual({
      kind: "promise",
      record: "tasks/create/quick-add",
      scenario: "task-added",
    });
    expect(hrefOf(promise!)).toBe(
      "atlas:promise/tasks/create/quick-add#task-added",
    );
    const term = refOf(`atlas:${termKind}/Deadline`);
    expect(term).toEqual({ kind: "term", term: "Deadline" });
    expect(hrefOf(term!)).toBe("atlas:term/Deadline");
  });

  it("leaves every other link to markdown", () => {
    expect(refOf("https://example.com")).toBeNull();
    expect(refOf("atlas:file/src/app.ts")).toBeNull();
    expect(refOf("atlas:anchor/src/app.ts#L3")).toBeNull();
    expect(refOf("atlas:role/developer")).toBeNull();
    expect(refOf("atlas:promise/no-scenario")).toBeNull();
    expect(refOf("atlas:record/")).toBeNull();
  });

  it("keeps a term that is not valid URI encoding as written", () => {
    expect(refOf("atlas:term/100%")).toEqual({ kind: "term", term: "100%" });
  });
});

describe("blocks the editor keeps as its own", () => {
  const page = [
    "Intro with [a page](atlas:wiki/guide/start).",
    "",
    "> [!WARNING] Mind the",
    "> second line.",
    "",
    "> A plain quote stays markdown.",
    "",
    "```atlas",
    LEGACY_YAML_LINES[0],
    LEGACY_YAML_LINES[1],
    "```",
    "",
    "```ts",
    "const kept = true;",
    "```",
  ].join("\n");

  it("cuts callouts and atlas fences out and keeps the rest as markdown", () => {
    expect(splitMarkdown(page)).toEqual([
      {
        kind: "markdown",
        text: "Intro with [a page](atlas:wiki/guide/start).",
      },
      { kind: "callout", tone: "warn", text: "Mind the second line." },
      { kind: "markdown", text: "> A plain quote stays markdown." },
      {
        kind: "embed",
        yaml: LEGACY_YAML,
      },
      { kind: "markdown", text: "```ts\nconst kept = true;\n```" },
    ]);
  });

  it("writes an embed back with its YAML verbatim, legacy keys included", () => {
    const yaml = LEGACY_YAML;
    expect(embedToMarkdown(yaml)).toBe("```atlas\n" + yaml + "\n```");
    expect(splitMarkdown(embedToMarkdown(yaml))).toEqual([
      { kind: "embed", yaml },
    ]);
  });

  it("writes a callout back that reads as the same callout", () => {
    const markdown = calloutToMarkdown("info", "Read **this** first.");
    expect(markdown).toBe("> [!NOTE]\n> Read **this** first.");
    expect(splitMarkdown(markdown)).toEqual([
      { kind: "callout", tone: "info", text: "Read **this** first." },
    ]);
  });

  it("names the record of an embed under the English or the legacy key", () => {
    expect(embedRecordOf(embedFenceOf("tasks/create/quick-add"))).toBe(
      "tasks/create/quick-add",
    );
    expect(
      embedRecordOf(
        "component: ScenarioLedger\nrecord: 'lists/core/list-store'",
      ),
    ).toBe("lists/core/list-store");
    expect(embedRecordOf("component: CoverageRing\narea: tasks")).toBeNull();
  });
});
