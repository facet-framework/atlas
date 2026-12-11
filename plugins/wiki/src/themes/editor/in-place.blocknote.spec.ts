/**
 * Editing keeps the page in place: the editor draws the blocks the reader draws,
 * in the same order and of the same kind, inside the reader's own article, with
 * the type and spacing tokens each layout's reader uses for that kind of block.
 *
 * jsdom applies no stylesheet, so the tokens are compared in the stylesheets
 * themselves: the reader's rule for a block against the `--wiki-ed-*` value the
 * editor takes in that layout (the layout's override, else the editor's default).
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { BlockNoteEditor } from "@blocknote/core";
import { parseSpans, type WikiBlock } from "../../wiki/markdown";
import { captureMap, loadMarkdown } from "./convert";
import { schema, type WikiEditorType } from "./schema";

const here = __dirname;
const css = (path: string) =>
  readFileSync(join(here, "..", path), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

/** Every rule of a stylesheet: its selector (whitespace collapsed) and declarations. */
function rules(sheet: string): Map<string, Record<string, string>> {
  const out = new Map<string, Record<string, string>>();
  for (const [, selector, body] of sheet.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const declarations: Record<string, string> = {};
    for (const part of body.split(";")) {
      const colon = part.indexOf(":");
      if (colon > 0)
        declarations[part.slice(0, colon).trim()] = part
          .slice(colon + 1)
          .replace(/\s+/g, " ")
          .trim();
    }
    const key = selector.replace(/\s+/g, " ").trim();
    out.set(key, { ...out.get(key), ...declarations });
  }
  return out;
}

function rule(
  sheet: Map<string, Record<string, string>>,
  selector: string,
): Record<string, string> {
  const found = sheet.get(selector);
  if (!found) throw new Error(`no rule for ${selector}`);
  return found;
}

/** The bottom of a `margin` shorthand of 1 to 4 values. */
const marginBottom = (margin: string) => {
  const values = margin.split(" ");
  return values[values.length > 2 ? 2 : 0];
};

const editor = rules(css("editor/editor.css"));
const defaults = rule(editor, ".wiki-editor");

type Layout = {
  name: string;
  sheet: Map<string, Record<string, string>>;
  /** The reader's article as the editor stands in it. */
  editing: string;
  /** Reader rule and property per editor property. */
  pairs: [string, string, string, (value: string) => string][];
};

const same = (value: string) => value;

const LAYOUTS: Layout[] = [
  {
    name: "the Book",
    sheet: rules(css("book/book.css")),
    editing: ".book-leaf__body[data-editing] .wiki-editor",
    pairs: [
      ["--wiki-ed-h2-size", ".book-h2", "font-size", same],
      ["--wiki-ed-h2-weight", ".book-h2", "font-weight", same],
      ["--wiki-ed-h2-line", ".book-h2", "line-height", same],
      ["--wiki-ed-h3-size", ".book-h3", "font-size", same],
      ["--wiki-ed-h3-line", ".book-h3", "line-height", same],
      ["--wiki-ed-gap", ".book-p", "margin", marginBottom],
      [
        "--wiki-ed-list-indent",
        ".book-list > li",
        "padding-inline-start",
        same,
      ],
      ["--wiki-ed-list-gap", ".book-list > li", "margin-block-end", same],
    ],
  },
  {
    name: "the Panes",
    sheet: rules(css("panes/panes.css")),
    editing: ".pn-prose--editing .wiki-editor",
    pairs: [
      ["--wiki-ed-h2-size", ".pn-h2", "font-size", same],
      ["--wiki-ed-h2-weight", ".pn-h2", "font-weight", same],
      ["--wiki-ed-h2-line", ".pn-h2", "line-height", same],
      ["--wiki-ed-h3-size", ".pn-h3", "font-size", same],
      ["--wiki-ed-h3-line", ".pn-h3", "line-height", same],
      [
        "--wiki-ed-gap",
        ".pn-prose .pn-block + .pn-block",
        "margin-block-start",
        same,
      ],
      ["--wiki-ed-list-indent", ".pn-list", "padding-inline-start", same],
      ["--wiki-ed-list-gap", ".pn-list li + li", "margin-block-start", same],
    ],
  },
];

describe("editing keeps the page in place", () => {
  for (const layout of LAYOUTS)
    describe(`in ${layout.name}`, () => {
      const overrides = rule(layout.sheet, layout.editing);
      it("draws each kind of block with the reader's type and spacing tokens", () => {
        for (const [property, selector, declaration, read] of layout.pairs) {
          const reader = rule(layout.sheet, selector)[declaration];
          expect(reader).toBeDefined();
          const edited = overrides[property] ?? defaults[property];
          expect({ property, value: edited }).toEqual({
            property,
            value: read(reader),
          });
        }
      });

      it("headings and lists take the editor's tokens, not BlockNote's", () => {
        const heading = rule(
          editor,
          '.wiki-editor .bn-block-outer > .bn-block > .bn-block-content[data-content-type="heading"]',
        );
        expect(heading["font-size"]).toBe("var(--wiki-ed-h2-size)");
        expect(heading["font-weight"]).toBe("var(--wiki-ed-h2-weight)");
        expect(heading["line-height"]).toBe("var(--wiki-ed-h2-line)");
        const inline = rule(
          editor,
          ".wiki-editor .bn-inline-content:is(p, h1, h2, h3, h4, h5, h6), .wiki-editor li",
        );
        expect(inline["font-size"]).toBe("inherit");
        expect(inline["line-height"]).toBe("inherit");
      });
    });

  it("draws the blocks the reader draws, in order and of the same kind", () => {
    const page = readFileSync(
      join(here, "fixtures", "wiki", "reading", "all-blocks.md"),
      "utf8",
    ).replace(/^---\n[\s\S]*?\n---\n/, "");
    const instance = BlockNoteEditor.create({
      schema,
    }) as unknown as WikiEditorType;
    const { blocks, map } = loadMarkdown(instance, page);
    instance.replaceBlocks(instance.document, blocks);
    captureMap(instance, map);
    const reader = parseSpans(page).blocks;
    expect(map.groups).toHaveLength(reader.length);
    const kinds = new Set(reader.map((block) => block.kind));
    for (const kind of [
      "heading",
      "paragraph",
      "list",
      "code",
      "quote",
      "table",
    ])
      expect(kinds).toContain(kind);
    /** What the reader draws for a block, by kind, heading rank and list order. */
    const drawn = (block: WikiBlock) =>
      block.kind === "heading"
        ? block.level === 2
          ? "h2"
          : "h3"
        : block.kind === "list"
          ? block.ordered
            ? "ordered list"
            : "list"
          : block.kind;
    /** The same, for the editor blocks one block of the page became. */
    const EDITOR_KINDS: Record<string, string> = {
      paragraph: "paragraph",
      bulletListItem: "list",
      numberedListItem: "ordered list",
      codeBlock: "code",
      quote: "quote",
      callout: "callout",
      table: "table",
      atlasEmbed: "embed",
      rawMarkdown: "raw",
    };
    const edited = (ids: string[]) => {
      const kinds = ids.map((id) => {
        const block = instance.getBlock(id)!;
        // The reader's h2 is the editor's level 1, every deeper level its h3.
        if (block.type === "heading")
          return (block.props as { level: number }).level === 1 ? "h2" : "h3";
        return EDITOR_KINDS[block.type] ?? block.type;
      });
      return [...new Set(kinds)].join("+");
    };
    const shown = map.groups.map((group) => edited(group.ids));
    // A raw block is drawn by the reader's own renderer; every other one keeps its kind.
    expect(shown).toEqual(
      reader.map((block, k) => (shown[k] === "raw" ? "raw" : drawn(block))),
    );
    // Only what the rich view cannot carry stays raw.
    const raw = map.groups.filter(
      (group) => instance.getBlock(group.ids[0])?.type === "rawMarkdown",
    );
    expect(raw.length).toBeLessThan(map.groups.length / 2);
  });
});
