/**
 * A block the editor keeps raw: drawn the way the reader draws it, from its own
 * source, and written back unchanged. The rich view does not edit it; the
 * Markdown view does.
 *
 * @facet: customization/documents/wiki-plugin
 * @facet-role: related
 */

import type { ReactNode } from "react";

import {
  parsePage,
  type WikiBlock,
  type WikiInline,
} from "../../wiki/markdown";
import type { WikiEditorType } from "./schema";

function Inlines({ inlines }: { inlines: WikiInline[] }): ReactNode {
  return inlines.map((part, index) => {
    switch (part.kind) {
      case "strong":
        return <strong key={index}>{part.text}</strong>;
      case "em":
        return <em key={index}>{part.text}</em>;
      case "code":
        return <code key={index}>{part.text}</code>;
      case "link":
      case "atlas":
      case "unsafe":
        return (
          <span key={index} className="wiki-ed-raw__link">
            {part.text}
          </span>
        );
      default:
        return part.text;
    }
  });
}

function Block({ block }: { block: WikiBlock }): ReactNode {
  switch (block.kind) {
    case "paragraph":
      return (
        <p>
          <Inlines inlines={block.inline} />
        </p>
      );
    case "heading": {
      const Heading = block.level <= 2 ? "h2" : block.level === 3 ? "h3" : "h4";
      return (
        <Heading>
          <Inlines inlines={block.inline} />
        </Heading>
      );
    }
    case "quote":
    case "callout":
      return (
        <blockquote>
          <Inlines inlines={block.inline} />
        </blockquote>
      );
    case "list": {
      const List = block.ordered ? "ol" : "ul";
      return (
        <List>
          {block.items.map((item, index) => (
            <li key={index}>
              <Inlines inlines={item.inline} />
              {item.blocks.map((child, n) => (
                <Block key={n} block={child} />
              ))}
            </li>
          ))}
        </List>
      );
    }
    case "code":
    case "embed":
      return <pre>{block.kind === "code" ? block.text : block.yaml}</pre>;
    case "table":
      return (
        <table>
          <thead>
            <tr>
              {block.head.map((cell, column) => (
                <th key={column} scope="col">
                  <Inlines inlines={cell} />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {block.rows.map((row, index) => (
              <tr key={index}>
                {row.map((cell, column) => (
                  <td key={column}>
                    <Inlines inlines={cell} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      );
    case "rule":
      return <hr />;
  }
}

export function RawView({ source, hint }: { source: string; hint: string }) {
  return (
    <div className="wiki-ed-raw" contentEditable={false} title={hint}>
      {parsePage(source).map((block, index) => (
        <Block key={index} block={block} />
      ))}
    </div>
  );
}

/** True when the selection or the cursor is in a raw markdown block. */
export function rawSelected(editor: WikiEditorType): boolean {
  try {
    const blocks = editor.getSelection()?.blocks ?? [
      editor.getTextCursorPosition().block,
    ];
    return blocks.some((block) => block.type === "rawMarkdown");
  } catch {
    return false;
  }
}
