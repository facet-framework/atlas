/**
 * The in-place wiki editor: BlockNote, without a UI kit, with every control drawn
 * from facet-ui. It replaces the article's body where it stands and takes the
 * article's typography, so reading and editing look like one page.
 *
 * Loaded lazily (`import()`), so the reading path never carries the editor.
 *
 * BlockNote (`@blocknote/core`, `@blocknote/react`, MPL-2.0) is used through its
 * headless view (`BlockNoteViewRaw`) with its default UI turned off: the slash menu,
 * the reference picker, the formatting toolbar and the commands view are the
 * wiki's own components fed by BlockNote's controllers.
 *
 * @facet: customization/documents/wiki-plugin
 * @facet-role: related
 */

import { useText } from "../../../../../frontend/src/plugin/components";
import "@blocknote/core/style.css";
import "./editor.css";

import {
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from "react";
import { createPortal } from "react-dom";
import {
  SuggestionMenu,
  filterSuggestionItems,
  insertOrUpdateBlockForSlashMenu,
} from "@blocknote/core/extensions";
import {
  de as deDictionary,
  en as enDictionary,
} from "@blocknote/core/locales";
import {
  BlockNoteViewRaw,
  FormattingToolbarController,
  SuggestionMenuController,
  useActiveStyles,
  useCreateBlockNote,
  useEditorState,
} from "@blocknote/react";
import {
  Icon,
  IconButton,
  Kbd,
  TextArea,
  type IconName,
} from "@facet-tools/ui";

import {
  pickItems,
  scenarioTitle,
  type PickItem,
  type PickKind,
} from "../picker";
import { ChipView } from "./chips";
import { rawSelected } from "./raw";
import {
  captureMap,
  checkedMarkdown,
  loadMarkdown,
  saveMarkdown,
  type SourceMap,
} from "./convert";
import { embedFenceOf } from "../markdown";
import { useWiki, wikiScenario, type Wiki } from "../view";
import { setEditorRawHint, setEditorWiki } from "./current";
import {
  PickerPopover,
  kindOfShortcut,
  grouped,
  makeInlinePicker,
  usePickLabels,
} from "./Picker";
import { chipOf, schema, type WikiEditorType } from "./schema";

/** What the edit bar asks of the editor. */
export type WikiEditorApi = {
  /** Opens the reference picker for a kind, anchored to the selection or `from`. */
  openPicker: (kind: PickKind, from?: HTMLElement | null) => void;
  /** Opens or closes the commands view, anchored to `from`. */
  toggleCommands: (from?: HTMLElement | null) => void;
  focus: () => void;
  /**
   * What a save of the rich text would drop that the reader did not delete
   * (references, images, embeds); empty when nothing is missing.
   */
  verify: () => string[];
};

export type WikiEditorProps = {
  /** The page's markdown when editing started, or the source after a source edit. */
  markdown: string;
  /** Shows the markdown source instead of the rich text. */
  source: boolean;
  /** A phone: the toolbar stays at the bottom, menus take the full width. */
  narrow: boolean;
  /**
   * The markdown the editor writes the page as, once loaded: the page's own text
   * when it was loaded from it, the baseline for "unsaved".
   */
  onReady: (markdown: string) => void;
  /** Puts the caret at the start of the first paragraph once loaded (Edit). */
  focusOnLoad?: boolean;
  onChange: (markdown: string) => void;
  /** Esc with no menu open: the host asks before discarding. */
  onEscape: () => void;
  apiRef: Ref<WikiEditorApi | null>;
};

const IS_MAC =
  typeof navigator !== "undefined" &&
  /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const MOD = IS_MAC ? "⌘" : "Ctrl";
const SHIFT = IS_MAC ? "⇧" : "Shift";
const ALT = IS_MAC ? "⌥" : "Alt";

/** The keyboard shortcuts of the Atlas commands. */
const SHORTCUT: Record<
  "page" | "record" | "scenario" | "term" | "commands",
  string[]
> = {
  page: [MOD, "K"],
  record: [MOD, SHIFT, "K"],
  scenario: [MOD, ALT, "K"],
  term: [MOD, SHIFT, "G"],
  commands: [MOD, "/"],
};

type PickerState = {
  kind: PickKind;
  anchor: DOMRect;
  /** Inserts a scenarios block for the chosen record instead of a chip. */
  embed?: boolean;
} | null;

type SlashItem = {
  key: string;
  title: string;
  group: string;
  icon: IconName;
  badge?: string;
  aliases?: string[];
  onItemClick: () => void;
};

function Keys({ keys }: { keys: string[] }) {
  return (
    <span className="wiki-keys">
      {keys.map((key) => (
        <Kbd key={key}>{key}</Kbd>
      ))}
    </span>
  );
}

/** The slash menu: Atlas references first, then text and blocks. */
function SlashMenu({
  items,
  selectedIndex,
  onItemClick,
  sheet,
  label,
}: {
  items: SlashItem[];
  selectedIndex: number | undefined;
  onItemClick?: (item: SlashItem) => void;
  sheet: boolean;
  label: string;
}) {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (selectedIndex === undefined) return;
    list.current
      ?.querySelector(`#bn-suggestion-menu-item-${selectedIndex}`)
      ?.scrollIntoView({ block: "nearest" });
  }, [selectedIndex]);
  const menu = (
    <div
      ref={list}
      id="bn-suggestion-menu"
      role="listbox"
      aria-label={label}
      className="wiki-slash"
      data-sheet={sheet || undefined}
    >
      {items.map((item, index) => [
        item.group !== items[index - 1]?.group ? (
          <div
            key={`g:${item.group}`}
            role="presentation"
            className="wiki-slash__group"
          >
            {item.group}
          </div>
        ) : null,
        <div
          key={item.key}
          id={`bn-suggestion-menu-item-${index}`}
          role="option"
          tabIndex={-1}
          aria-selected={index === selectedIndex}
          className="wiki-slash__item"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => onItemClick?.(item)}
          onKeyDown={(event) => {
            if (event.key === "Enter") onItemClick?.(item);
          }}
        >
          <span className="wiki-slash__icon" aria-hidden="true">
            <Icon name={item.icon} size={16} />
          </span>
          <span className="wiki-slash__title">{item.title}</span>
          {item.badge ? (
            <span className="wiki-slash__badge">{item.badge}</span>
          ) : null}
        </div>,
      ])}
    </div>
  );
  return sheet ? createPortal(menu, document.body) : menu;
}

/** Bold, code and the four Atlas references, on a selection or at the bottom. */
function Toolbar({
  editor,
  onPick,
  docked,
}: {
  editor: WikiEditorType;
  onPick: (kind: PickKind, from: HTMLElement) => void;
  docked?: boolean;
}) {
  const { t } = useText();
  const styles = useActiveStyles(editor);
  const pick = (kind: PickKind, label: string, icon: IconName) => (
    <IconButton
      size="small"
      variant="quiet"
      icon={icon}
      label={t(label)}
      data-pick={kind}
      onMouseDown={(event) => event.preventDefault()}
      onClick={(event) => onPick(kind, event.currentTarget as HTMLElement)}
    />
  );
  return (
    <div
      className="wiki-toolbar"
      data-docked={docked || undefined}
      role="toolbar"
      aria-label={t("ui.wiki-src-themes-editor.wikieditor-editing")}
    >
      <button
        type="button"
        className="wiki-toolbar__style"
        aria-pressed={!!styles.bold}
        aria-label={t("ui.wiki-src-themes-editor.wikieditor-bold")}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => editor.toggleStyles({ bold: true })}
      >
        <strong>B</strong>
      </button>
      <IconButton
        size="small"
        variant="quiet"
        icon="code"
        label={t("ui.wiki-src-themes-editor.wikieditor-code")}
        pressed={!!styles.code}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => editor.toggleStyles({ code: true })}
      />
      <span className="wiki-toolbar__rule" aria-hidden="true" />
      {pick(
        "page",
        "ui.wiki-src-themes-editor.wikieditor-link-wiki-page",
        "file",
      )}
      {pick(
        "record",
        "ui.wiki-src-themes-editor.wikieditor-link-record",
        "document",
      )}
      {pick(
        "scenario",
        "ui.wiki-src-themes-editor.wikieditor-link-scenario",
        "checkUnderline",
      )}
      {pick(
        "term",
        "ui.wiki-src-themes-editor.wikieditor-glossary-term",
        "book",
      )}
    </div>
  );
}

/**
 * The sample chip each command inserts, as the commands view shows it: drawn from
 * the wiki's own first page, record, scenario and term, so it shows what a chip
 * of this wiki looks like.
 */
function sampleChip(
  wiki: Wiki,
  kind: "page" | "record" | "scenario" | "term",
): ReactNode {
  switch (kind) {
    case "page":
      return <ChipView kind="page" label={wiki.pages[0]?.title ?? "Page"} />;
    case "record": {
      const record = wiki.records[0];
      return (
        <ChipView
          kind="record"
          label={record?.label ?? "record"}
          record={record}
        />
      );
    }
    case "scenario": {
      const record = wiki.records.find((r) => r.scenarios.length);
      const scenario = record?.scenarios[0];
      return (
        <ChipView
          kind="scenario"
          recordId={record?.id ?? ""}
          label={scenarioTitle(scenario?.id ?? "scenario")}
          scenario={
            record && scenario
              ? wikiScenario(wiki, record.id, scenario.id)
              : undefined
          }
        />
      );
    }
    case "term":
      return <ChipView kind="term" label={wiki.terms[0]?.term ?? "Term"} />;
  }
}

/** The commands view: what can be inserted, how, and what it looks like. */
function Commands({
  anchor,
  sheet,
  onClose,
}: {
  anchor: DOMRect;
  sheet: boolean;
  onClose: () => void;
}) {
  const { t } = useText();
  const wiki = useWiki();
  const box = useRef<HTMLDivElement>(null);
  const [style, setStyle] = useState<React.CSSProperties>({ opacity: 0 });
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || sheet) {
      setStyle({});
      return;
    }
    const left = Math.max(
      8,
      Math.min(
        anchor.right - el.offsetWidth,
        window.innerWidth - el.offsetWidth - 8,
      ),
    );
    setStyle({ left, top: anchor.bottom + 8 });
  }, [anchor, sheet]);
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      onClose();
    }
  });
  const onOutside = useEffectEvent((event: PointerEvent) => {
    const target = event.target as HTMLElement | null;
    if (
      box.current?.contains(target) ||
      target?.closest("[data-commands-toggle]")
    )
      return;
    onClose();
  });
  useEffect(() => {
    const key = (event: KeyboardEvent) => onKey(event);
    const down = (event: PointerEvent) => onOutside(event);
    window.addEventListener("keydown", key, true);
    window.addEventListener("pointerdown", down, true);
    box.current?.focus({ preventScroll: true });
    return () => {
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("pointerdown", down, true);
    };
  }, []);
  const rows: {
    key: string;
    icon: IconName;
    label: string;
    triggers: string[][];
    inserts: ReactNode;
  }[] = [
    {
      key: "page",
      icon: "file",
      label: "ui.wiki-src-themes-editor.wikieditor-wiki-page",
      triggers: [["[["], SHORTCUT.page],
      inserts: sampleChip(wiki, "page"),
    },
    {
      key: "record",
      icon: "document",
      label: "ui.wiki-src-themes-editor.wikieditor-record",
      triggers: [["@"], SHORTCUT.record],
      inserts: sampleChip(wiki, "record"),
    },
    {
      key: "scenario",
      icon: "checkUnderline",
      label: "ui.wiki-src-themes-editor.wikieditor-scenario",
      triggers: [["@"], SHORTCUT.scenario],
      inserts: sampleChip(wiki, "scenario"),
    },
    {
      key: "term",
      icon: "book",
      label: "ui.wiki-src-themes-editor.wikieditor-glossary-term",
      triggers: [SHORTCUT.term],
      inserts: sampleChip(wiki, "term"),
    },
    {
      key: "embed",
      icon: "layers",
      label: "ui.wiki-src-themes-editor.wikieditor-embed-record-scenarios",
      triggers: [["/"]],
      inserts: (
        <span className="wiki-chip" data-kind="embed">
          <Icon name="checkUnderline" size={14} />
          ScenarioLedger
        </span>
      ),
    },
    {
      key: "h2",
      icon: "contents",
      label: "ui.wiki-src-themes-editor.wikieditor-heading",
      triggers: [["##"]],
      inserts: (
        <span className="wiki-cmd__sample" data-kind="h2">
          {t("ui.wiki-src-themes-editor.wikieditor-heading")}
        </span>
      ),
    },
    {
      key: "list",
      icon: "list",
      label: "ui.wiki-src-themes-editor.wikieditor-bulleted-list",
      triggers: [["-"]],
      inserts: (
        <span className="wiki-cmd__sample">
          — {t("ui.wiki-src-themes-editor.wikieditor-bulleted-list")}
        </span>
      ),
    },
    {
      key: "code",
      icon: "code",
      label: "ui.wiki-src-themes-editor.wikieditor-code-block",
      triggers: [["```"]],
      inserts: <code className="wiki-cmd__sample">yaml</code>,
    },
  ];
  return createPortal(
    <div
      ref={box}
      tabIndex={-1}
      role="dialog"
      aria-label={t("ui.wiki-src-themes-editor.wikieditor-commands")}
      className="wiki-cmd"
      data-sheet={sheet || undefined}
      style={style}
    >
      <table className="wiki-cmd__table">
        <thead>
          <tr>
            <th scope="col">
              {t("ui.wiki-src-themes-editor.wikieditor-command")}
            </th>
            <th scope="col">
              {t("ui.wiki-src-themes-editor.wikieditor-shortcut")}
            </th>
            <th scope="col">
              {t("ui.wiki-src-themes-editor.wikieditor-inserts")}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key}>
              <th scope="row">
                <Icon name={row.icon} size={16} />
                {t(row.label)}
              </th>
              <td>
                <span className="wiki-cmd__triggers">
                  {row.triggers.map((keys) => (
                    <Keys key={keys.join("+")} keys={keys} />
                  ))}
                </span>
              </td>
              <td>{row.inserts}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="wiki-cmd__foot">
        <Keys keys={SHORTCUT.commands} />
        <span>{t("ui.wiki-src-themes-editor.wikieditor-commands")}</span>
      </p>
    </div>,
    document.body,
  );
}

/** Where a floating thing anchors: the selection, else the control, else the caret's block. */
/** Keeps BlockNote's formatting toolbar closed. */
const TOOLBAR_HIDDEN = { useFloatingOptions: { open: false } };

function anchorOf(editor: WikiEditorType, from?: HTMLElement | null): DOMRect {
  const selection = editor.getSelectionBoundingBox();
  if (selection && selection.width + selection.height > 0) return selection;
  if (from) return from.getBoundingClientRect();
  const dom = window.getSelection();
  if (dom?.rangeCount) {
    const rect = dom.getRangeAt(0).getBoundingClientRect();
    if (rect.width + rect.height > 0) return rect;
  }
  return editor.domElement?.getBoundingClientRect() ?? new DOMRect();
}

/** Height of what the app keeps fixed at the bottom of the screen, outside `own`. */
function bottomChrome(own: HTMLElement | null): number {
  const y = window.innerHeight - 1;
  let top = window.innerHeight;
  for (const x of [window.innerWidth / 4, window.innerWidth / 2]) {
    for (const el of document.elementsFromPoint(x, y)) {
      if (own?.contains(el) || el.closest(".wiki-toolbar")) continue;
      for (let node: Element | null = el; node; node = node.parentElement) {
        const position = getComputedStyle(node).position;
        if (position === "fixed" || position === "sticky") {
          top = Math.min(top, node.getBoundingClientRect().top);
          break;
        }
      }
    }
  }
  return Math.max(0, window.innerHeight - top);
}

/** The blocks a caret can stand in. */
const TEXT_BLOCKS: string[] = [
  "paragraph",
  "heading",
  "bulletListItem",
  "numberedListItem",
  "quote",
  "callout",
];

export default function WikiEditor({
  markdown,
  source,
  narrow,
  onReady,
  focusOnLoad,
  onChange,
  onEscape,
  apiRef,
}: WikiEditorProps) {
  const { t, locale } = useText();
  const wiki = useWiki();
  // Chips and embeds draw in BlockNote's own node views, outside this tree.
  setEditorWiki(wiki);
  setEditorRawHint(
    t("ui.wiki-src-themes-editor.wikieditor-edit-block-markdown-view"),
  );
  const pickLabels = usePickLabels();
  const german = locale.startsWith("de");
  const editor = useCreateBlockNote({
    schema,
    dictionary: german ? deDictionary : enDictionary,
    tables: { headers: true },
    // `atlas:` references are links the wiki draws as chips (see ../markdown.ts).
    links: {
      isValidLink: (href: string) =>
        /^(https?|mailto|tel|atlas):/i.test(href) || href.startsWith("#"),
    },
  });
  // A raw block holds markdown the rich view cannot format: no toolbar over it.
  const inRaw = useEditorState({
    editor,
    selector: ({ editor: current }) => rawSelected(current as WikiEditorType),
  });
  const [picker, setPicker] = useState<PickerState>(null);
  const [commands, setCommands] = useState<DOMRect | null>(null);
  const loaded = useRef<string | null>(null);
  /* The loaded page's blocks with their source text, for a minimal save. */
  const sourceMap = useRef<SourceMap | null>(null);
  const wrapper = useRef<HTMLDivElement>(null);
  const menuWasOpen = useRef(false);

  /* Loads the markdown into the editor: at the start and after the source was edited. */
  useEffect(() => {
    if (source || loaded.current === markdown) return;
    const first = loaded.current === null;
    const { blocks, map } = loadMarkdown(editor, markdown);
    editor.replaceBlocks(editor.document, blocks);
    captureMap(editor, map);
    sourceMap.current = map;
    const normal = saveMarkdown(editor, map);
    loaded.current = normal;
    onReady(normal);
    // Edit puts the caret at the start of the first paragraph, so typing and Esc
    // work at once, without a click into the page first.
    if (first && focusOnLoad) {
      // A raw block or an embed is not text: the caret goes to the first block
      // that is, and with none the editor only takes the focus.
      const start =
        editor.document.find((block) => block.type === "paragraph") ??
        editor.document.find((block) => TEXT_BLOCKS.includes(block.type));
      if (start) editor.setTextCursorPosition(start, "start");
      requestAnimationFrame(() => editor.focus());
    }
    // The editor reloads only for markdown it did not write itself: the start
    // and the source view. `onReady` is the host's and may change identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, markdown, editor]);

  const openPicker = (
    kind: PickKind,
    from?: HTMLElement | null,
    embed?: boolean,
  ) => {
    setCommands(null);
    setPicker({ kind, anchor: anchorOf(editor, from), embed });
  };

  useImperativeHandle(apiRef, () => ({
    openPicker: (kind, from) => openPicker(kind, from),
    toggleCommands: (from) =>
      setCommands((open) =>
        open ? null : (from?.getBoundingClientRect() ?? anchorOf(editor)),
      ),
    focus: () => editor.focus(),
    verify: () =>
      source || !sourceMap.current
        ? []
        : checkedMarkdown(editor, sourceMap.current).missing,
  }));

  const closePicker = () => {
    setPicker(null);
    requestAnimationFrame(() => editor.focus());
  };

  const pickInto = (item: PickItem, embed?: boolean) => {
    setPicker(null);
    editor.focus();
    if (embed && item.ref.kind === "record") {
      const here = editor.getTextCursorPosition().block;
      editor.insertBlocks(
        [{ type: "atlasEmbed", props: { yaml: embedFenceOf(item.ref.id) } }],
        here,
        "after",
      );
      return;
    }
    const selected = editor.getSelectedText().trim();
    editor.insertInlineContent([chipOf(item.ref, selected || item.title), " "]);
  };

  /* Shortcuts while the editor has the focus; Esc with no menu open asks to leave.
     The capture phase notes whether a menu was open before BlockNote closes it. */
  const onKeyCapture = useEffectEvent((event: KeyboardEvent) => {
    menuWasOpen.current =
      !!editor.getExtension(SuggestionMenu)?.shown() || !!picker || !!commands;
    const mod = IS_MAC ? event.metaKey : event.ctrlKey;
    if (!mod) return;
    const key = event.key.toLowerCase();
    const kind = kindOfShortcut(event);
    if (kind) {
      event.preventDefault();
      event.stopPropagation();
      openPicker(kind);
    } else if (key === "/") {
      event.preventDefault();
      event.stopPropagation();
      setCommands((open) => (open ? null : anchorOf(editor)));
    }
  });
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    // BlockNote marks every Esc as handled; whether a menu was open is what counts.
    if (event.key !== "Escape" || menuWasOpen.current) return;
    event.preventDefault();
    onEscape();
  });
  useEffect(() => {
    const el = wrapper.current;
    if (!el) return;
    const capture = (event: KeyboardEvent) => onKeyCapture(event);
    const bubble = (event: KeyboardEvent) => onKey(event);
    el.addEventListener("keydown", capture, true);
    el.addEventListener("keydown", bubble);
    return () => {
      el.removeEventListener("keydown", capture, true);
      el.removeEventListener("keydown", bubble);
    };
  }, []);

  /*
   * On a phone the docked toolbar rides above the on-screen keyboard, and above the
   * app's own bottom bar (Atlas's tab bar) when no keyboard covers it: the bar is
   * measured, so a click on the toolbar never lands on a tab.
   */
  useEffect(() => {
    const view = window.visualViewport;
    if (!narrow || !view) return;
    const place = () => {
      const covered = Math.max(
        0,
        window.innerHeight - view.height - view.offsetTop,
      );
      const keyboard = Math.max(covered, bottomChrome(wrapper.current));
      const bar =
        wrapper.current?.querySelector<HTMLElement>(
          ".wiki-toolbar[data-docked]",
        )?.offsetHeight ?? 0;
      const root = document.documentElement.style;
      root.setProperty("--wiki-keyboard", `${keyboard}px`);
      root.setProperty("--wiki-sheet-bottom", `${keyboard + bar}px`);
    };
    place();
    view.addEventListener("resize", place);
    view.addEventListener("scroll", place);
    return () => {
      view.removeEventListener("resize", place);
      view.removeEventListener("scroll", place);
      document.documentElement.style.removeProperty("--wiki-keyboard");
      document.documentElement.style.removeProperty("--wiki-sheet-bottom");
    };
  }, [narrow]);

  const slashItems = (query: string): SlashItem[] => {
    const atlas = t("ui.wiki-src-themes-editor.wikieditor-atlas");
    const text = t("ui.wiki-src-themes-editor.wikieditor-text");
    const blocks = t("ui.wiki-src-themes-editor.wikieditor-blocks");
    const block = (type: string, props?: Record<string, unknown>) => () =>
      insertOrUpdateBlockForSlashMenu(editor, { type, props } as never);
    const all: SlashItem[] = [
      {
        key: "page",
        title: t("ui.wiki-src-themes-editor.wikieditor-wiki-page"),
        group: atlas,
        icon: "file",
        badge: SHORTCUT.page.join(IS_MAC ? "" : "+"),
        aliases: ["link", "wiki", "page"],
        onItemClick: () => openPicker("page"),
      },
      {
        key: "record",
        title: t("ui.wiki-src-themes-editor.wikieditor-record"),
        group: atlas,
        icon: "document",
        badge: SHORTCUT.record.join(IS_MAC ? "" : "+"),
        aliases: ["record"],
        onItemClick: () => openPicker("record"),
      },
      {
        key: "scenario",
        title: t("ui.wiki-src-themes-editor.wikieditor-scenario"),
        group: atlas,
        icon: "checkUnderline",
        badge: SHORTCUT.scenario.join(IS_MAC ? "" : "+"),
        aliases: ["scenario", "promise"],
        onItemClick: () => openPicker("scenario"),
      },
      {
        key: "term",
        title: t("ui.wiki-src-themes-editor.wikieditor-glossary-term"),
        group: atlas,
        icon: "book",
        badge: SHORTCUT.term.join(IS_MAC ? "" : "+"),
        aliases: ["glossary", "term"],
        onItemClick: () => openPicker("term"),
      },
      {
        key: "embed",
        title: t("ui.wiki-src-themes-editor.wikieditor-embed-record-scenarios"),
        group: atlas,
        icon: "layers",
        aliases: ["embed", "scenarios", "ledger"],
        onItemClick: () => openPicker("record", null, true),
      },
      {
        key: "paragraph",
        title: t("ui.wiki-src-themes-editor.wikieditor-paragraph"),
        group: text,
        icon: "menu",
        onItemClick: block("paragraph"),
      },
      {
        key: "h2",
        title: t("ui.wiki-src-themes-editor.wikieditor-heading"),
        group: text,
        icon: "contents",
        badge: "##",
        aliases: ["heading", "h2"],
        onItemClick: block("heading", { level: 2 }),
      },
      {
        key: "h3",
        title: t("ui.wiki-src-themes-editor.wikieditor-subheading"),
        group: text,
        icon: "contents",
        badge: "###",
        aliases: ["heading", "h3"],
        onItemClick: block("heading", { level: 3 }),
      },
      {
        key: "bullets",
        title: t("ui.wiki-src-themes-editor.wikieditor-bulleted-list"),
        group: text,
        icon: "list",
        badge: "-",
        aliases: ["list", "ul"],
        onItemClick: block("bulletListItem"),
      },
      {
        key: "numbers",
        title: t("ui.wiki-src-themes-editor.wikieditor-numbered-list"),
        group: text,
        icon: "list",
        badge: "1.",
        aliases: ["list", "ol"],
        onItemClick: block("numberedListItem"),
      },
      {
        key: "quote",
        title: t("ui.wiki-src-themes-editor.wikieditor-quote"),
        group: text,
        icon: "quote",
        badge: ">",
        onItemClick: block("quote"),
      },
      {
        key: "table",
        title: t("ui.wiki-src-themes-editor.wikieditor-table"),
        group: blocks,
        icon: "table",
        onItemClick: () =>
          insertOrUpdateBlockForSlashMenu(editor, {
            type: "table",
            content: {
              type: "tableContent",
              headerRows: 1,
              rows: [{ cells: ["", ""] }, { cells: ["", ""] }],
            },
          } as never),
      },
      {
        key: "code",
        title: t("ui.wiki-src-themes-editor.wikieditor-code-block"),
        group: blocks,
        icon: "code",
        badge: "```",
        onItemClick: block("codeBlock"),
      },
      {
        key: "note",
        title: t("ui.wiki-src-themes-editor.wikieditor-note"),
        group: blocks,
        icon: "info",
        aliases: ["callout", "info", "note"],
        onItemClick: block("callout", { tone: "info" }),
      },
      {
        key: "warning",
        title: t("ui.wiki-src-themes-editor.wikieditor-warning"),
        group: blocks,
        icon: "warning",
        aliases: ["callout", "warn", "warning"],
        onItemClick: block("callout", { tone: "warn" }),
      },
    ];
    return filterSuggestionItems(all, query);
  };

  const [InlinePages] = useState(() =>
    makeInlinePicker(
      t("ui.wiki-src-themes-editor.wikieditor-wiki-page"),
      () => narrow,
    ),
  );
  const [InlineMentions] = useState(() =>
    makeInlinePicker(
      t("ui.wiki-src-themes-editor.wikieditor-record"),
      () => narrow,
    ),
  );

  return (
    <div
      ref={wrapper}
      className="wiki-editor"
      data-narrow={narrow || undefined}
    >
      {source ? (
        <TextArea
          variant="code"
          className="wiki-editor__source"
          aria-label={t("ui.wiki-src-themes-editor.wikieditor-markdown")}
          value={markdown}
          onValueChange={onChange}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              onEscape();
            }
          }}
        />
      ) : null}
      <div hidden={source} className="wiki-editor__rich">
        <BlockNoteViewRaw
          editor={editor}
          formattingToolbar={false}
          linkToolbar={false}
          slashMenu={false}
          sideMenu={false}
          filePanel={false}
          tableHandles={false}
          emojiPicker={false}
          onChange={() => {
            if (loaded.current === null || !sourceMap.current) return;
            const next = saveMarkdown(editor, sourceMap.current);
            loaded.current = next;
            onChange(next);
          }}
        >
          <SuggestionMenuController<(query: string) => Promise<SlashItem[]>>
            triggerCharacter="/"
            getItems={async (query) => slashItems(query)}
            onItemClick={(item: SlashItem) => item.onItemClick()}
            suggestionMenuComponent={(props) => (
              <SlashMenu
                {...props}
                sheet={narrow}
                label={t("ui.wiki-src-themes-editor.wikieditor-commands")}
              />
            )}
          />
          <SuggestionMenuController<(query: string) => Promise<PickItem[]>>
            triggerCharacter="[["
            getItems={async (query) =>
              grouped(pickItems(wiki, "page", query, pickLabels).items)
            }
            onItemClick={(item: PickItem) => pickInto(item)}
            suggestionMenuComponent={InlinePages}
          />
          <SuggestionMenuController<(query: string) => Promise<PickItem[]>>
            triggerCharacter="@"
            getItems={async (query) =>
              grouped(pickItems(wiki, "mention", query, pickLabels).items)
            }
            onItemClick={(item: PickItem) => pickInto(item)}
            suggestionMenuComponent={InlineMentions}
          />
          {narrow ? null : (
            <FormattingToolbarController
              floatingUIOptions={inRaw ? TOOLBAR_HIDDEN : undefined}
              formattingToolbar={() => (
                <Toolbar
                  editor={editor}
                  onPick={(kind, from) => openPicker(kind, from)}
                />
              )}
            />
          )}
        </BlockNoteViewRaw>
      </div>
      {narrow && !source ? (
        <Toolbar
          editor={editor}
          docked
          onPick={(kind, from) => openPicker(kind, from)}
        />
      ) : null}
      {picker ? (
        <PickerPopover
          kind={picker.kind}
          onKind={(kind) =>
            setPicker((current) => (current ? { ...current, kind } : current))
          }
          anchor={picker.anchor}
          sheet={narrow}
          onPick={(item) => pickInto(item, picker.embed)}
          onClose={closePicker}
        />
      ) : null}
      {commands ? (
        <Commands
          anchor={commands}
          sheet={narrow}
          onClose={() => setCommands(null)}
        />
      ) : null}
    </div>
  );
}
