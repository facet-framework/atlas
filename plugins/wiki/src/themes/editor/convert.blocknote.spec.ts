/**
 * A page through the real editor and back: BlockNote parses the markdown, the
 * wiki's own parts become chips and blocks, and writing it out again gives the
 * page's grammar back, legacy kinds in their English form. A save keeps every
 * block the reader did not change byte for byte.
 *
 * Runs in the `editor` Jest project, which compiles BlockNote's ES modules.
 */

import { rawSelected } from "./raw";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { BlockNoteEditor } from "@blocknote/core";
import legacyNames from "../../../internal/wiki/locales/de.json";
import {
  captureMap,
  carriedOf,
  carryAtlasLinks,
  checkedMarkdown,
  editorToMarkdown,
  loadMarkdown,
  markdownToEditor,
  restoreAtlasLinks,
  saveMarkdown,
  type SourceMap,
} from "./convert";
import { schema, type WikiEditorType } from "./schema";

function roundTrip(markdown: string): { editor: WikiEditorType; out: string } {
  const editor = BlockNoteEditor.create({
    schema,
  }) as unknown as WikiEditorType;
  const blocks = markdownToEditor(editor, markdown);
  editor.replaceBlocks(editor.document, blocks);
  return { editor, out: editorToMarkdown(editor) };
}

const PAGE = [
  "## Before you start",
  "",
  "Read [Getting started](atlas:wiki/guide/start), [quick add](atlas:record/tasks/create/quick-add),",
  "[task added](atlas:promise/tasks/create/quick-add#task-added) and [Due date](atlas:term/Due%20date).",
  "",
  "> [!WARNING]",
  "> Do **not** skip this.",
  "",
  "```atlas",
  "component: ScenarioLedger",
  "record: tasks/create/quick-add",
  "```",
  "",
  "* one",
  "* two",
  "",
  "See [the docs](https://example.com).",
  "",
].join("\n");

it("draws the wiki's references as chips and its blocks as blocks", () => {
  const { editor } = roundTrip(PAGE);
  const types = editor.document.map((block) => block.type);
  expect(types).toEqual([
    "heading",
    "paragraph",
    "callout",
    "atlasEmbed",
    "bulletListItem",
    "bulletListItem",
    "paragraph",
  ]);
  const chips = (editor.document[1].content as { type: string }[])
    .map((part) => part.type)
    .filter((type) => type !== "text");
  expect(chips).toEqual(["wikiLink", "recordLink", "scenarioLink", "termLink"]);
});

it("writes the page back in the atlas grammar", () => {
  const { out } = roundTrip(PAGE);
  expect(out).toContain("## Before you start");
  expect(out).toContain("[Getting started](atlas:wiki/guide/start)");
  expect(out).toContain("[quick add](atlas:record/tasks/create/quick-add)");
  expect(out).toContain(
    "[task added](atlas:promise/tasks/create/quick-add#task-added)",
  );
  expect(out).toContain("[Due date](atlas:term/Due%20date)");
  expect(out).toContain("> [!WARNING]\n> Do **not** skip this.");
  expect(out).toContain(
    "```atlas\ncomponent: ScenarioLedger\nrecord: tasks/create/quick-add\n```",
  );
  expect(out).toContain("[the docs](https://example.com)");
  // A second pass changes nothing: the editor's own form is stable.
  expect(roundTrip(out).out).toBe(out);
});

it("reads legacy German kinds and selectors and keeps an embed verbatim", () => {
  const { references, selectors } = legacyNames;
  const yaml = [
    `${selectors.component}: ScenarioLedger`,
    `${selectors.promise}: tasks/create/quick-add`,
  ].join("\n");
  const legacy = [
    `See [the scenario](atlas:${references.promise}/tasks/create/quick-add#task-added).`,
    "",
    "```atlas",
    yaml,
    "```",
    "",
  ].join("\n");
  const { out } = roundTrip(legacy);
  expect(out).toContain(
    "[the scenario](atlas:promise/tasks/create/quick-add#task-added)",
  );
  expect(out).toContain("```atlas\n" + yaml + "\n```");
});

it("keeps a link to a page that does not exist as a link to that page", () => {
  const { out } = roundTrip("Go to [a lost page](atlas:wiki/guide/gone).\n");
  expect(out).toBe("Go to [a lost page](atlas:wiki/guide/gone).\n");
});

/* Saving keeps what was not changed ------------------------------------------------- */

function opened(markdown: string): { editor: WikiEditorType; map: SourceMap } {
  const editor = BlockNoteEditor.create({
    schema,
  }) as unknown as WikiEditorType;
  const { blocks, map } = loadMarkdown(editor, markdown);
  editor.replaceBlocks(editor.document, blocks);
  captureMap(editor, map);
  return { editor, map };
}

const changedLines = (before: string, after: string) => {
  const a = before.split("\n");
  const b = after.split("\n");
  expect(b).toHaveLength(a.length);
  return a.filter((line, index) => line !== b[index]).length;
};

const CASES: Record<string, string> = {
  "a titled reference": 'See [rec](atlas:record/a/b "Title") here.\n',
  "a reference-style link": "See [rec][r].\n\n[r]: atlas:record/a/b\n",
  "an atlas autolink": "See <atlas:record/a/b> here.\n",
  "a web autolink": "An autolink <https://example.com> here.\n",
  "a href with parentheses": "See [rec](atlas:wiki/guide/a_(b)) here.\n",
  "file and contents links":
    "See [f](atlas:file/src/x.ts) and [c](atlas:contents) here.\n",
  "references inside code":
    "Use `[x](atlas:record/a/b)` literally.\n\n```md\n[x](atlas:record/a/b)\n```\n",
  "mixed inline and blocks":
    "Some *em* and __strong__ text\nwrapped on two lines.\n\n- a\n- b\n\n1) one\n\nSetext\n======\n\n<div>html</div>\n\nFootnote[^1].\n\n[^1]: note\n",
  "a table with a reference":
    "| a | b |\n|---|:-:|\n| [r](atlas:record/a/b) | 2 |\n",
  "a plain table": "| a | b |\n| --- | --- |\n| [r](atlas:record/a/b) | 2 |\n",
  "nested references": "- [r](atlas:record/a/b)\n  - [w](atlas:wiki/x)\n",
  "a javascript link": "Click [me](javascript:alert(1)).\n",
  "a carrier that carries no atlas href":
    "Click [me](https://atlas.invalid/javascript%3Aalert(1)).\n",
  "an image": "![alt](atlas:file/img.png)\n",
  "a quote with a reference": "> quote with [r](atlas:record/a/b)\n",
  "a link title": '[docs](https://example.com "The docs")\n',
  "details HTML": "<details><summary>More</summary>Hidden detail.</details>\n",
  "an aligned table": "| Name | Count |\n|:-----|------:|\n| a    | 1     |\n",
  "a soft wrap": "One line\nand the next.\n",
  "no trailing newline": "Only text",
  "blank lines around": "\n\nText\n\n\n",
  "CRLF line ends":
    "# Title\r\n\r\nOne line\r\nand the next.\r\n\r\n- a\r\n- b\r\n",
  "mixed line ends": "First\r\n\r\nSecond\n\nThird\r\n",
};

describe("a save with no change", () => {
  for (const [name, markdown] of Object.entries(CASES))
    it(`writes ${name} back byte for byte`, () => {
      const { editor, map } = opened(markdown);
      expect(saveMarkdown(editor, map)).toBe(markdown.trim() ? markdown : "");
      expect(checkedMarkdown(editor, map).missing).toEqual([]);
    });
});

/** Every markdown page under `dir`, front matter cut off as the editor gets it. */
function pages(dir: string): [string, string][] {
  return readdirSync(dir).flatMap((name): [string, string][] => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return pages(path);
    if (!name.endsWith(".md")) return [];
    const raw = readFileSync(path, "utf8");
    return [[path, raw.replace(/^---\n[\s\S]*?\n---\n/, "")]];
  });
}

describe("the fixture wiki", () => {
  const corpus = pages(join(__dirname, "fixtures", "wiki"));
  it("has pages", () => expect(corpus.length).toBeGreaterThan(30));
  for (const [path, body] of corpus)
    it(`round-trips ${path.split("fixtures/")[1]} unchanged`, () => {
      const { editor, map } = opened(body);
      expect(saveMarkdown(editor, map)).toBe(body);
    });
});

describe("an edit", () => {
  const page = readFileSync(
    join(__dirname, "fixtures", "wiki", "reading", "all-blocks.md"),
    "utf8",
  ).replace(/^---\n[\s\S]*?\n---\n/, "");

  it("of one word changes one line", () => {
    const { editor, map } = opened(page);
    const last = editor.document.at(-1)!;
    editor.updateBlock(last, {
      content: [{ type: "text", text: "The final paragraph.", styles: {} }],
    });
    const out = saveMarkdown(editor, map);
    expect(out).toContain("The final paragraph.");
    expect(changedLines(page, out)).toBe(1);
  });

  it("of one list item keeps the list's bullet", () => {
    const { editor, map } = opened("- a\n- b\n- c\n");
    const second = editor.document[1];
    editor.updateBlock(second, {
      content: [{ type: "text", text: "bee", styles: {} }],
    });
    expect(saveMarkdown(editor, map)).toBe("- a\n- bee\n- c\n");
  });

  it("keeps the raw blocks around it as they were", () => {
    const markdown = CASES["mixed inline and blocks"];
    const { editor, map } = opened(markdown);
    expect(
      editor.document.filter((block) => block.type === "rawMarkdown"),
    ).not.toHaveLength(0);
    const first = editor.document[0];
    editor.updateBlock(first, {
      content: [{ type: "text", text: "Plain text.", styles: {} }],
    });
    const out = saveMarkdown(editor, map);
    expect(out.startsWith("Plain text.\n\n- a\n- b")).toBe(true);
    expect(out).toContain("Setext\n======");
    expect(out).toContain("<div>html</div>");
    expect(out).toContain("[^1]: note");
  });

  it("of a new block adds it without touching the rest", () => {
    const { editor, map } = opened(page);
    editor.insertBlocks(
      [{ type: "paragraph", content: "Added." }],
      editor.document.at(-1)!,
      "after",
    );
    const out = saveMarkdown(editor, map);
    expect(out).toBe(`${page.replace(/\n$/, "")}\n\nAdded.\n`);
  });

  it("of one word on a CRLF page changes one line and keeps CRLF", () => {
    const crlf = page.replace(/\n/g, "\r\n");
    const { editor, map } = opened(crlf);
    const last = editor.document.at(-1)!;
    editor.updateBlock(last, {
      content: [{ type: "text", text: "The final paragraph.", styles: {} }],
    });
    const out = saveMarkdown(editor, map);
    expect(out).toContain("The final paragraph.\r\n");
    expect(out.replace(/\r\n/g, "")).not.toMatch(/[\r\n]/);
    expect(out.split("\r\n")).toHaveLength(crlf.split("\r\n").length);
    const before = crlf.split("\r\n");
    expect(
      out.split("\r\n").filter((line, index) => line !== before[index]),
    ).toEqual(["The final paragraph."]);
  });

  it("of a new block on a CRLF page writes it with CRLF", () => {
    const crlf = "First\r\n\r\nSecond\r\n";
    const { editor, map } = opened(crlf);
    editor.insertBlocks(
      [{ type: "paragraph", content: "Middle" }],
      editor.document[0],
      "after",
    );
    expect(saveMarkdown(editor, map)).toBe(
      "First\r\n\r\nMiddle\r\n\r\nSecond\r\n",
    );
  });

  it("inside one line of a hard-wrapped paragraph rewrites only that line", () => {
    const wrapped =
      "The first line of a paragraph\nthat is wrapped by hand\nacross three lines.\n\nNext.\n";
    const { editor, map } = opened(wrapped);
    editor.updateBlock(editor.document[0], {
      content: [
        {
          type: "text",
          text: "The first line of a paragraph that is folded by hand across three lines.",
          styles: {},
        },
      ],
    });
    expect(saveMarkdown(editor, map)).toBe(
      "The first line of a paragraph\nthat is folded by hand\nacross three lines.\n\nNext.\n",
    );
  });

  it("across a hard wrap writes the paragraph on one line", () => {
    const wrapped = "One two\nthree four.\n";
    const { editor, map } = opened(wrapped);
    editor.updateBlock(editor.document[0], {
      content: [{ type: "text", text: "One 2 3 four.", styles: {} }],
    });
    expect(saveMarkdown(editor, map)).toBe("One 2 3 four.\n");
  });

  it("that deletes a reference's block is not refused", () => {
    const { editor, map } = opened(page);
    const withReference = editor.document.find((block) =>
      JSON.stringify(block.content).includes("recordLink"),
    )!;
    editor.removeBlocks([withReference]);
    const { markdown, missing } = checkedMarkdown(editor, map);
    expect(missing).toEqual([]);
    expect(markdown).not.toContain("atlas:record/customization");
  });
});

describe("the guard before a save", () => {
  it("names what a lossy serialisation would drop", () => {
    const { editor, map } = opened(
      "Read [the plugin](atlas:record/customization/documents/wiki-plugin).\n",
    );
    editor.updateBlock(editor.document[0], {
      content: [
        { type: "text", text: "Read again ", styles: {} },
        ...(editor.document[0].content as never[]).slice(1),
      ],
    });
    // A serialiser that loses links, as BlockNote does for schemes it does not trust.
    const lossy = editor.blocksToMarkdownLossy.bind(editor);
    editor.blocksToMarkdownLossy = ((blocks: never) =>
      lossy(blocks).replace(/\]\([^)]*\)/g, "]()")) as never;
    expect(checkedMarkdown(editor, map).missing).toEqual([
      "atlas:record/customization/documents/wiki-plugin",
    ]);
  });
});

describe("carried atlas: links", () => {
  it("keep a title and an autolink through a full serialisation", () => {
    const markdown =
      'See [rec](atlas:record/a/b "Title") and <atlas:wiki/x>.\n';
    expect(roundTrip(markdown).out).toBe(markdown);
    expect(carryAtlasLinks(markdown)).not.toContain("](atlas:");
  });

  it("escape quotes and backslashes in a carried title", () => {
    const markdown =
      String.raw`See [rec](atlas:record/a/b "Say \"hi\" \\ there").` + "\n";
    const carried = carryAtlasLinks(markdown);
    expect(carriedOf(/\((https:[^)]+)\)/.exec(carried)![1])!.title).toBe(
      String.raw`Say "hi" \ there`,
    );
    expect(restoreAtlasLinks(carried)).toBe(markdown);
    expect(roundTrip(markdown).out).toBe(markdown);
  });

  it("restore only a carried atlas href", () => {
    const evil = "[me](https://atlas.invalid/javascript%3Aalert(1))";
    expect(carriedOf("https://atlas.invalid/javascript%3Aalert(1)")).toBeNull();
    expect(restoreAtlasLinks(evil)).toBe(evil);
    expect(
      restoreAtlasLinks("[r](https://atlas.invalid/atlas%3Arecord%2Fa%2Fb)"),
    ).toBe("[r](atlas:record/a/b)");
  });
});

describe("the formatting toolbar", () => {
  it("is not offered while the cursor is in a raw block", () => {
    const { editor } = opened("Text.\n\n<div>html</div>\n\nMore.\n");
    const [text, raw, more] = editor.document;
    expect(raw.type).toBe("rawMarkdown");
    editor.setTextCursorPosition(text);
    expect(rawSelected(editor)).toBe(false);
    editor.setTextCursorPosition(raw);
    expect(rawSelected(editor)).toBe(true);
    editor.setSelection(text, more);
    expect(rawSelected(editor)).toBe(true);
  });
});
