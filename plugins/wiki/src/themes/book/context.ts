/**
 * What every part of the Book can ask of the reader's state.
 *
 * @facet: customization/documents/wiki-plugin
 * @facet-role: related
 */

import { createContext, useContext } from "react";
import type { Page } from "../view";
import type { BookText } from "./text";

export type BookActions = BookText & {
  /** Opens a page; `origin` is the index link pressed, so its title can fly. */
  go: (path: string | null, origin?: Element | null) => void;
  /** The note under the pointer or the focus, else the pinned one. */
  activeNote: string | null;
  /** The inline that made the active note active; the hairline starts there. */
  hover: (id: string | null, from?: HTMLElement | null) => void;
  /** Pins a note (a click), or unpins it when it is pinned. */
  pin: (id: string, from?: HTMLElement | null) => void;
  /** Record notes that show their scenarios; in narrow mode, footnotes that are open. */
  expanded: ReadonlySet<string>;
  toggle: (id: string) => void;
  /** Edits this page in place, or writes a page that does not exist yet. */
  edit: (path?: string) => void;
  /** Opens a record in Atlas. */
  openRecord: (id: string) => void;
  /** A page's status as the reader reads it; an unknown one as written. */
  status: (page: Pick<Page, "status" | "rawStatus">) => string;
  narrow: boolean;
  reduced: boolean;
};

export const BookContext = createContext<BookActions | null>(null);

export function useBook(): BookActions {
  const value = useContext(BookContext);
  if (!value) throw new Error("Book parts must render inside <Book>");
  return value;
}
