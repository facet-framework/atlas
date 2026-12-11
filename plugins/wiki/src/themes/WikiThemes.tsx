/**
 * The wiki with switchable layouts. `WikiThemes` owns what the layouts share: the
 * page being edited in place, the reader's question to Atlas's chat, the pages read
 * in this visit, and the reader's choice of layout. Each layout draws the place the
 * host shows its own way and gets the editor, the edit bar and the Layout menu to
 * place where it wants them.
 *
 * Switching keeps the page and the work: the place is the host's, an open editor
 * and its unsaved text are held here, and the conversation is Atlas's own. The new
 * layout fades in once; nothing waits for it, and the heading the reader was at
 * lands where it stood.
 *
 * Saving goes through the host boundary only: an edit replaces the body of the page
 * on a branch of its own with the digest of what was read (`editPage`), so a page
 * changed meanwhile is refused rather than overwritten and the front matter stays
 * byte for byte; a new page is proposed the same way with its header as fields
 * (`proposePage`).
 *
 * @facet: customization/documents/wiki-plugin
 * @facet-role: primary
 */

import { useText } from "../../../../frontend/src/plugin/components";
import "./themes.css";

import {
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Button, Dialog, IconButton } from "@facet-tools/ui";

import { useCall } from "../bus";
import { WikiAddress } from "../model/address";
import {
  branchSlug,
  editableBody,
  editPage,
  proposePage,
  wikiBranchName,
  type WikiCreated,
} from "../wiki/host";
import { Book } from "./book/Book";
import { prefersReducedMotion } from "./book/motion";
import { ARTICLE_ATTRIBUTE, type WikiThemeProps } from "./contract";
import { EditableLine } from "./EditableLine";
import { EditBar } from "./EditBar";
import type { WikiEditorApi } from "./editor/WikiEditor";
import { LayoutMenu } from "./LayoutMenu";
import { useTheme, type WikiTheme } from "./model";
import { Panes } from "./panes/Panes";
import type { PickKind } from "./picker";
import {
  WikiContext,
  pageByAddress,
  wikiPage,
  type Page,
  type Wiki,
} from "./view";

const loadEditor = () => import("./editor/WikiEditor");
const WikiEditor = lazy(loadEditor);

/** Below this width (the wiki's own) the editor takes its phone form. */
const NARROW_BELOW = 840;
/** Places remembered for the search's "Recent". */
const RECENT_KEPT = 20;

/** What a save ended with, as the reader is told. */
export type SaveOutcome =
  | { kind: "proposed"; result: WikiCreated }
  | { kind: "unversioned"; result: WikiCreated }
  | { kind: "changed"; message: string }
  | { kind: "refused"; message: string }
  /** Refused before sending: the save would drop what the reader did not delete. */
  | { kind: "guarded"; missing: string[] };

/** The host's answer to a save, read into what the reader is told. */
export function outcomeOf(result: WikiCreated): SaveOutcome {
  if (result.failedAt) {
    const message = result.error ?? "";
    // The host's words for a page whose digest no longer matches (`ifMatch`).
    return /changed after it was read/i.test(message)
      ? { kind: "changed", message }
      : { kind: "refused", message };
  }
  return result.unversioned
    ? { kind: "unversioned", result }
    : { kind: "proposed", result };
}

/** A page by a place: its path, its address, or the address without `wiki:`. */
export function resolvePlace(wiki: Wiki, place: string): Page | undefined {
  return (
    wikiPage(wiki, place) ??
    pageByAddress(wiki, place) ??
    pageByAddress(wiki, WikiAddress(place))
  );
}

type Editing = {
  path: string;
  /** False while the page exists only in the editor. */
  exists: boolean;
  /** The markdown being edited. */
  draft: string;
  /** The markdown as the editor first wrote it back; null until it has loaded. */
  baseline: string | null;
  source: boolean;
  saving: boolean;
  confirm: boolean;
  /** A new page's title and lead; an existing page keeps its front matter. */
  title: string;
  lead: string;
  /** Just opened with Edit: the editor takes the focus once it has loaded. */
  fresh: boolean;
};

export type WikiThemesProps = {
  wiki: Wiki;
  place: string | null;
  onNavigate: (place: string | null) => void;
  /** Asks Atlas's chat about the wiki's page; false when the host refused. */
  onAsk: (ask: { label: string; quote?: string }) => boolean;
  onOpenRecord: (id: string) => void;
  /** What the host measured about the wiki, shown above every page. */
  notes?: ReactNode;
  /** The layout to start with instead of the reader's stored choice (tests). */
  theme?: WikiTheme;
  reducedMotion?: boolean;
};

/** Text selected inside the article, as a passage to ask about, with where it stands. */
function selectedPassage(
  root: HTMLElement,
): { text: string; rect: DOMRect } | null {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || !selection.rangeCount) return null;
  const range = selection.getRangeAt(0);
  const node = range.commonAncestorContainer;
  const el = node instanceof Element ? node : node.parentElement;
  const article = el?.closest(`[${ARTICLE_ATTRIBUTE}]`);
  if (!article || !root.contains(article) || el?.closest("[contenteditable]"))
    return null;
  const text = selection.toString().replace(/\s+/g, " ").trim();
  if (text.length < 3) return null;
  const rects = range.getClientRects();
  const rect = rects[0] ?? range.getBoundingClientRect();
  return { text, rect };
}

/** The last article heading above the upper third of the screen, and where it stands. */
function headingInView(
  stage: HTMLElement | null,
): { text: string; top: number } | null {
  if (!stage) return null;
  const line = window.innerHeight / 3;
  let found: { text: string; top: number } | null = null;
  for (const h of stage.querySelectorAll<HTMLElement>(
    `[${ARTICLE_ATTRIBUTE}] :is(h2, h3)`,
  )) {
    const { top } = h.getBoundingClientRect();
    if (top > line) break;
    const text = h.textContent?.trim();
    if (text) found = { text, top };
  }
  return found;
}

/** The nearest ancestor that scrolls on its own, or null for the window. */
function scrollerOf(el: HTMLElement): HTMLElement | null {
  for (let node = el.parentElement; node; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node);
    if (
      (overflowY === "auto" || overflowY === "scroll") &&
      node.scrollHeight > node.clientHeight
    )
      return node;
  }
  return null;
}

/** What a save ended with, above the page until the reader closes it. */
function SaveNotice({
  outcome,
  onReopen,
  onClose,
}: {
  outcome: SaveOutcome;
  onReopen: () => void;
  onClose: () => void;
}) {
  const { t } = useText();
  const failed =
    outcome.kind === "changed" ||
    outcome.kind === "refused" ||
    outcome.kind === "guarded";
  const result =
    outcome.kind === "proposed" || outcome.kind === "unversioned"
      ? outcome.result
      : null;
  return (
    <div
      className="wiki-saved"
      role={failed ? "alert" : "status"}
      data-tone={failed ? "bad" : "ok"}
      data-testid={
        outcome.kind === "changed"
          ? "wiki-edit-changed"
          : outcome.kind === "refused"
            ? "wiki-edit-error"
            : outcome.kind === "guarded"
              ? "wiki-edit-guarded"
              : "wiki-edit-result"
      }
    >
      <div className="wiki-saved__text">
        {outcome.kind === "proposed" ? (
          <p className="wiki-saved__title">
            {t("ui.wiki-src-themes.wikithemes-proposed-branch-branch", {
              branch: outcome.result.branch,
            })}
          </p>
        ) : outcome.kind === "unversioned" ? (
          <p className="wiki-saved__title">
            {t("ui.wiki-src-themes.wikithemes-saved-without-git-versioning")}
          </p>
        ) : outcome.kind === "changed" ? (
          <p className="wiki-saved__title">
            {t(
              "ui.wiki-src-themes.wikithemes-page-changed-after-you-opened-your",
            )}
          </p>
        ) : outcome.kind === "guarded" ? (
          <p className="wiki-saved__title">
            {t("ui.wiki-src-themes.wikithemes-not-saved")}{" "}
            <span className="wiki-saved__why">
              {t(
                "ui.wiki-src-themes.wikithemes-save-would-drop-items-which-you",
                { items: outcome.missing.join(", ") },
              )}
            </span>
          </p>
        ) : (
          <p className="wiki-saved__title">
            {t("ui.wiki-src-themes.wikithemes-not-saved")}{" "}
            <span className="wiki-saved__why">{outcome.message}</span>
          </p>
        )}
        {result?.sha ? (
          <p className="wiki-saved__meta">
            {t("ui.wiki-src-themes.wikithemes-commit-sha", {
              sha: result.sha.slice(0, 8),
            })}
          </p>
        ) : null}
        {result?.url ? (
          <p className="wiki-saved__meta">
            <a href={result.url} target="_blank" rel="noreferrer noopener">
              {result.url}
            </a>
          </p>
        ) : null}
        {result?.note ? (
          <p className="wiki-saved__meta">{result.note.trim()}</p>
        ) : null}
        {result?.hint ? (
          <p className="wiki-saved__meta">{result.hint}</p>
        ) : null}
      </div>
      {failed && outcome.kind !== "guarded" ? (
        <Button size="small" onClick={onReopen}>
          {t("ui.wiki-src-themes.wikithemes-back-your-text")}
        </Button>
      ) : null}
      <IconButton
        icon="close"
        variant="quiet"
        size="small"
        label={t("ui.wiki-src-themes.wikithemes-close")}
        onClick={onClose}
      />
    </div>
  );
}

export function WikiThemes({
  wiki,
  place,
  onNavigate,
  onAsk,
  onOpenRecord,
  notes,
  theme: forcedTheme,
  reducedMotion,
}: WikiThemesProps) {
  const { t, locale } = useText();
  const call = useCall();
  const [storedTheme, storeTheme] = useTheme();
  const theme = forcedTheme ?? storedTheme;
  const [layoutOpen, setLayoutOpen] = useState(false);
  const [narrow, setNarrow] = useState(false);
  const [systemReduced] = useState(prefersReducedMotion);
  const reduced = !!reducedMotion || systemReduced;

  const resolve = (target: string) => resolvePlace(wiki, target);
  // The place as the layouts read it: a page by its path, whatever named it.
  const shown = place ? (resolve(place)?.path ?? place) : null;
  const page = shown ? (resolve(shown) ?? null) : null;

  /* The pages read in this visit, newest first, for the search's "Recent". */
  const [recent, setRecent] = useState<string[]>([]);
  const [lastShown, setLastShown] = useState<string | null>(null);
  if (page && lastShown !== page.path) {
    setLastShown(page.path);
    setRecent((current) =>
      [page.path, ...current.filter((p) => p !== page.path)].slice(
        0,
        RECENT_KEPT,
      ),
    );
  }

  /* Editing ----------------------------------------------------------------------- */

  const [editing, setEditing] = useState<Editing | null>(null);
  const [outcome, setOutcome] = useState<SaveOutcome | null>(null);
  /* The draft of a save that failed, so "Back to your text" finds it again. */
  const kept = useRef<Editing | null>(null);
  const editorApi = useRef<WikiEditorApi | null>(null);
  const dirty =
    !!editing &&
    ((editing.baseline !== null && editing.draft !== editing.baseline) ||
      (!editing.exists && (!!editing.title.trim() || !!editing.lead.trim())));

  const startDraft = (target: string): Editing => {
    const current = resolve(target);
    const name = (target.split("/").pop() ?? target).replace(/\.md$/, "");
    return {
      path: current?.path ?? target,
      exists: !!current,
      draft: current ? editableBody(current.source) : "",
      baseline: null,
      source: false,
      saving: false,
      confirm: false,
      title:
        current?.title ??
        name.charAt(0).toUpperCase() + name.slice(1).replace(/-/g, " "),
      lead: current?.excerpt ?? "",
      fresh: true,
    };
  };

  const edit = (target: string) => {
    void loadEditor();
    setLayoutOpen(false);
    setOutcome(null);
    setEditing(startDraft(target));
  };
  const stopEditing = () => setEditing(null);
  const cancel = () => {
    if (!editing) return;
    if (dirty) setEditing({ ...editing, confirm: true });
    else stopEditing();
  };
  const save = async () => {
    if (!editing || editing.saving || !dirty) return;
    // The rich text is checked before anything is sent: a save that would drop a
    // reference, an image or an embed the reader did not delete is refused, and
    // the editor stays open with the text as it is.
    const missing = editing.source ? [] : (editorApi.current?.verify() ?? []);
    if (missing.length) {
      setOutcome({ kind: "guarded", missing });
      return;
    }
    setOutcome(null);
    const draft = editing;
    setEditing({ ...draft, saving: true });
    const current = resolve(draft.path);
    let result: WikiCreated;
    if (current) {
      result = await editPage(
        {
          path: current.path,
          raw: current.source.raw,
          body: draft.draft,
          title: current.title,
        },
        call,
      );
    } else {
      const title =
        draft.title.trim() || t("ui.wiki-src-themes.wikithemes-new-page");
      result = await proposePage(
        {
          branch: wikiBranchName(
            `new-${branchSlug(draft.path)}-${Date.now().toString(36)}`,
          ),
          path: draft.path,
          write: {
            front: {
              title,
              summary: draft.lead.trim() || undefined,
              status: "draft",
              body: draft.draft,
            },
          },
          message: `docs(wiki): ${title}`,
          title: `docs(wiki): ${title}`,
          prText: t("ui.wiki-src-themes.wikithemes-adds-wiki-page-path", {
            path: `\`${draft.path}\``,
          }),
        },
        call,
      );
    }
    const next = outcomeOf(result);
    setOutcome(next);
    if (next.kind === "changed" || next.kind === "refused") {
      // Nothing is lost: the text waits for the reader, the editor closes.
      kept.current = { ...draft, saving: false, confirm: false, fresh: true };
    } else kept.current = null;
    setEditing(null);
  };
  const reopen = () => {
    const draft = kept.current;
    if (!draft) return;
    void loadEditor();
    setOutcome(null);
    setEditing(draft);
  };

  /* Ask ------------------------------------------------------------------------------ */

  const ask = (quote?: string, path?: string) => {
    const target = (path ? resolve(path) : undefined) ?? page;
    onAsk({
      label: target?.title ?? t("ui.wiki-src-themes.wikithemes-wiki"),
      quote,
    });
  };

  /* "Ask about this" on a passage marked in the article. */
  const root = useRef<HTMLDivElement>(null);
  const [passage, setPassage] = useState<{
    text: string;
    rect: DOMRect;
  } | null>(null);
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    let frameId = 0;
    const read = () => {
      cancelAnimationFrame(frameId);
      frameId = requestAnimationFrame(() => setPassage(selectedPassage(el)));
    };
    document.addEventListener("selectionchange", read);
    window.addEventListener("scroll", read, { passive: true });
    return () => {
      cancelAnimationFrame(frameId);
      document.removeEventListener("selectionchange", read);
      window.removeEventListener("scroll", read);
    };
  }, []);

  /* Layout: the wiki's own width decides the phone forms. */
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const measure = () =>
      setNarrow(el.getBoundingClientRect().width < NARROW_BELOW);
    measure();
    const resize = new ResizeObserver(measure);
    resize.observe(el);
    return () => resize.disconnect();
  }, []);

  /* The editor's chunk loads when the reader points at Edit, before the press. */
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const warm = (event: Event) => {
      if (
        (event.target as Element | null)?.closest?.(
          '[data-book="edit"], [data-wiki-edit]',
        )
      )
        void loadEditor();
    };
    el.addEventListener("pointerover", warm);
    el.addEventListener("focusin", warm);
    return () => {
      el.removeEventListener("pointerover", warm);
      el.removeEventListener("focusin", warm);
    };
  }, []);

  /* Switching layout: one fade of the new layout; a second switch cuts the first. */
  const stage = useRef<HTMLDivElement>(null);
  const switched = useRef(false);
  /* The heading the reader was at, so the other layout opens at the same place. */
  const readingAt = useRef<{ text: string; top: number } | null>(null);
  const chooseTheme = (next: WikiTheme) => {
    if (next === theme) return;
    readingAt.current = headingInView(stage.current);
    switched.current = true;
    storeTheme(next);
  };
  useLayoutEffect(() => {
    const el = stage.current;
    if (!el || !switched.current) return;
    switched.current = false;
    // The layout menu is part of each layout's bar; the focus returns to its button.
    el.querySelector<HTMLElement>('[data-wiki="layout"]')?.focus({
      preventScroll: true,
    });
    const heading = readingAt.current;
    readingAt.current = null;
    if (heading) {
      const target = [
        ...el.querySelectorAll<HTMLElement>(
          `[${ARTICLE_ATTRIBUTE}] :is(h2, h3)`,
        ),
      ].find((h) => h.textContent?.trim() === heading.text);
      if (target) {
        // The heading lands where it stood: same distance from the top of the screen.
        target.scrollIntoView({ block: "start" });
        const delta = target.getBoundingClientRect().top - heading.top;
        const scroller = scrollerOf(target);
        if (scroller) scroller.scrollTop += delta;
        else window.scrollBy(0, delta);
      }
    }
    el.getAnimations?.().forEach((animation) => animation.cancel());
    if (reduced || typeof el.animate !== "function") return;
    const style = getComputedStyle(el);
    const duration =
      parseFloat(style.getPropertyValue("--t-motion-duration-move")) || 360;
    el.animate([{ opacity: 0 }, { opacity: 1 }], {
      duration,
      easing: style.getPropertyValue("--t-motion-ease-out") || "ease-out",
    });
  }, [theme, reduced]);

  /* The pieces a layout places ---------------------------------------------------------- */

  const tools = (
    <LayoutMenu
      theme={theme}
      open={layoutOpen}
      onOpenChange={setLayoutOpen}
      onTheme={chooseTheme}
    />
  );

  const editingPage = editing ? resolve(editing.path) : null;
  const editingSlot = editing
    ? {
        path: editing.path,
        creating: !editing.exists,
        title: editing.exists ? (
          (editingPage?.title ?? editing.title)
        ) : (
          <EditableLine
            value={editing.title}
            label={t("ui.wiki-src-themes.wikithemes-title")}
            className="wiki-line--title"
            onChange={(title) =>
              setEditing((current) =>
                current ? { ...current, title } : current,
              )
            }
            onDone={() =>
              stage.current
                ?.querySelector<HTMLElement>(".wiki-line--lead")
                ?.focus()
            }
          />
        ),
        lead: editing.exists ? (
          (editingPage?.excerpt ?? "")
        ) : (
          <EditableLine
            value={editing.lead}
            label={t("ui.wiki-src-themes.wikithemes-lead")}
            className="wiki-line--lead"
            onChange={(lead) =>
              setEditing((current) =>
                current ? { ...current, lead } : current,
              )
            }
            onDone={() => editorApi.current?.focus()}
          />
        ),
        bar: (
          <EditBar
            title={editingPage?.title || editing.title || editing.path}
            dirty={dirty}
            saving={editing.saving}
            canSave={dirty}
            source={editing.source}
            narrow={narrow}
            onCancel={cancel}
            onSave={() => void save()}
            onSource={() =>
              setEditing((current) =>
                current ? { ...current, source: !current.source } : current,
              )
            }
            onPick={(kind: PickKind, from) =>
              editorApi.current?.openPicker(kind, from)
            }
            onCommands={(from) => editorApi.current?.toggleCommands(from)}
            tools={theme === "book" ? tools : null}
          />
        ),
        body: (
          <Suspense fallback={<div className="wiki-editor-wait" />}>
            <WikiEditor
              // A new language builds a new editor (BlockNote's own strings
              // come from its dictionary); the draft and the baseline stay.
              key={`${editing.path}:${locale}`}
              apiRef={editorApi}
              markdown={editing.draft}
              source={editing.source}
              narrow={narrow}
              focusOnLoad={editing.fresh}
              onReady={(normal) =>
                setEditing((current) =>
                  current
                    ? {
                        ...current,
                        baseline: current.baseline ?? normal,
                        draft: normal,
                        fresh: false,
                      }
                    : current,
                )
              }
              onChange={(draft) =>
                setEditing((current) =>
                  current ? { ...current, draft } : current,
                )
              }
              onEscape={cancel}
            />
          </Suspense>
        ),
      }
    : null;

  const allNotes =
    notes || outcome ? (
      <>
        {notes}
        {outcome ? (
          <SaveNotice
            outcome={outcome}
            onReopen={reopen}
            onClose={() => setOutcome(null)}
          />
        ) : null}
      </>
    ) : null;

  const themeProps: WikiThemeProps = {
    place: shown,
    onNavigate,
    recent,
    resolve,
    tools,
    notes: allNotes,
    editing: editingSlot,
    onEdit: edit,
    onAsk: (path) => ask(undefined, path),
    onOpenRecord,
    reducedMotion: reduced,
  };

  return (
    <WikiContext.Provider value={wiki}>
      <div
        ref={root}
        className="wiki-themes"
        data-theme={theme}
        data-testid="wiki-themes"
      >
        <div ref={stage} className="wiki-themes__stage">
          {theme === "panes" ? (
            <Panes key="panes" {...themeProps} />
          ) : (
            <Book key="book" {...themeProps} />
          )}
        </div>
        {passage && !editing ? (
          <div
            className="wiki-ask-this"
            style={{
              left: passage.rect.left + passage.rect.width / 2,
              top: passage.rect.top,
            }}
          >
            <Button
              size="small"
              icon="spark"
              data-wiki="ask-this"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                ask(passage.text);
                window.getSelection()?.removeAllRanges();
                setPassage(null);
              }}
            >
              {t("ui.wiki-src-themes.wikithemes-ask-about")}
            </Button>
          </div>
        ) : null}
        {editing?.confirm ? (
          <Dialog
            open
            title={t("ui.wiki-src-themes.wikithemes-discard-your-changes")}
            onOpenChange={(open) => {
              // Esc or a press outside means "Keep editing": back into the editor.
              if (!open) {
                setEditing((current) =>
                  current ? { ...current, confirm: false } : current,
                );
                requestAnimationFrame(() => editorApi.current?.focus());
              }
            }}
            footer={
              <div className="wiki-confirm">
                <Button
                  data-autofocus
                  onClick={() => {
                    setEditing((current) =>
                      current ? { ...current, confirm: false } : current,
                    );
                    requestAnimationFrame(() => editorApi.current?.focus());
                  }}
                >
                  {t("ui.wiki-src-themes.wikithemes-keep-editing")}
                </Button>
                <Button
                  variant="danger"
                  data-wiki="discard"
                  onClick={stopEditing}
                >
                  {t("ui.wiki-src-themes.wikithemes-discard")}
                </Button>
              </div>
            }
          >
            {null}
          </Dialog>
        ) : null}
      </div>
    </WikiContext.Provider>
  );
}
