/**
 * The wiki the open editor reads. BlockNote draws chips and embed blocks in node
 * views of its own, so they read the wiki from here instead of from a React
 * context; `WikiEditor` sets it on every render.
 *
 * @facet: customization/documents/wiki-plugin
 * @facet-role: related
 */

import type { Wiki } from "../view";

let current: Wiki | null = null;

export function setEditorWiki(wiki: Wiki): void {
  current = wiki;
}

export function editorWiki(): Wiki | null {
  return current;
}

let rawHint = "";

/** The hint a raw block shows: where it is edited. Set with the reader's language. */
export function setEditorRawHint(hint: string): void {
  rawHint = hint;
}

export function editorRawHint(): string {
  return rawHint;
}
