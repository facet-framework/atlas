/**
 * What a wiki layout gets from `WikiThemes`, and gives back.
 *
 * A layout owns its arrangement and its motion. What the layouts share belongs to
 * `WikiThemes`: the place the host shows, the page being edited, the reader's
 * question to the chat. So switching the layout keeps the page and the work on it.
 *
 * The place is the host's. A layout never keeps its own idea of which page is
 * open: it asks `onNavigate`, the host pushes the address, and the new place comes
 * back in. Back, forward and a shared link therefore always agree with the page.
 *
 * @facet: customization/documents/wiki-plugin
 * @facet-role: related
 */

import type { ReactNode } from "react";
import type { Page } from "./view";

export type WikiEditing = {
  path: string;
  /** Whether the page exists yet; a new page has an editable title and lead. */
  creating: boolean;
  /** The editor, drawn where the page's body stands, in the page's typography. */
  body: ReactNode;
  /** The slim edit bar, drawn in the wiki bar's place. */
  bar: ReactNode;
  /** The title and the lead line: editable for a new page, as written for an edit. */
  title: ReactNode;
  lead: ReactNode;
};

export type WikiThemeProps = {
  /**
   * The place the host shows: a page's path (`reading/a.md`), a category's list
   * (`category:<key>[:<filter>]`), or null for the wiki's start. A path no page
   * has stays a path; the layout offers to write it.
   */
  place: string | null;
  /** Opens a place through the host, so the address, back and forward follow. */
  onNavigate: (place: string | null) => void;
  /** Places the reader opened in this visit, newest first, for the search's "Recent". */
  recent: readonly string[];
  /** A page by path. */
  resolve: (path: string) => Page | undefined;
  /** Controls every layout shows in its bar, after its own: the Layout menu. */
  tools: ReactNode;
  /** What the host measured about the wiki (no git, a failed read), above every page. */
  notes: ReactNode;
  /** The page being edited in place, or null while reading. */
  editing: WikiEditing | null;
  /** Starts editing a page, or writing a page that does not exist yet. */
  onEdit: (path: string) => void;
  /** Opens Atlas's chat about a page; without a path, the page the place names. */
  onAsk: (path?: string) => void;
  /** Opens a record in Atlas. */
  onOpenRecord: (id: string) => void;
  reducedMotion?: boolean;
};

/** The marker on a layout's article: a selection there offers "Ask about this". */
export const ARTICLE_ATTRIBUTE = "data-wiki-article";

/** The route of a category's page list; `*` lists every page. */
export const CATEGORY_ROUTE = "category:";
