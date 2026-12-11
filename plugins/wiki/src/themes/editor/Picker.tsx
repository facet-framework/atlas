/**
 * The reference picker: one list for wiki pages, records, scenarios and terms. It
 * stands in a popover anchored to the selection (from a toolbar button, a shortcut
 * or the slash menu) and inline under the caret (typed `[[` or `@`), and looks the
 * same in both.
 *
 * @facet: customization/documents/wiki-plugin
 * @facet-role: related
 */

import { useText } from "../../../../../frontend/src/plugin/components";
import {
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { createPortal } from "react-dom";
import { Dot, Icon, SearchField, Tabs, type IconName } from "@facet-tools/ui";

import {
  pickItems,
  type PickItem,
  type PickKind,
  type PickLabels,
} from "../picker";
import { useLifecycleLabel } from "../../../../../frontend/src/plugin/components";
import { lifecycleTone } from "../model";
import { useWiki } from "../view";

const KIND_ICON: Record<PickItem["kind"], IconName> = {
  page: "file",
  record: "document",
  scenario: "checkUnderline",
  term: "book",
};

/** Items grouped by their `group` in first-seen order, so a heading stands once. */
function grouped(items: PickItem[]): PickItem[] {
  const order: string[] = [];
  const by = new Map<string, PickItem[]>();
  for (const item of items) {
    const key = item.group ?? "";
    if (!by.has(key)) {
      by.set(key, []);
      order.push(key);
    }
    by.get(key)?.push(item);
  }
  return order.flatMap((key) => by.get(key) ?? []);
}

type ListProps = {
  items: PickItem[];
  active: number | undefined;
  onPick: (item: PickItem) => void;
  onActive?: (index: number) => void;
  /** Ids of the options, so a field or the editor can point at the active one. */
  optionId: (index: number) => string;
  id?: string;
  label: string;
  /** Matches beyond the drawn items. */
  more?: number;
};

export function PickerList({
  items,
  active,
  onPick,
  onActive,
  optionId,
  id,
  label,
  more = 0,
}: ListProps) {
  const { t } = useText();
  const lifecycle = useLifecycleLabel();
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    if (active === undefined) return;
    list.current
      ?.querySelector(`#${CSS.escape(optionId(active))}`)
      ?.scrollIntoView({ block: "nearest" });
  }, [active, optionId]);
  return (
    <ul
      ref={list}
      id={id}
      role="listbox"
      aria-label={label}
      className="wiki-pick__list"
    >
      {items.length === 0 ? (
        <li role="presentation" className="wiki-pick__empty">
          {t("ui.wiki-src-themes-editor.picker-no-match")}
        </li>
      ) : null}
      {items.map((item, index) => {
        const heading =
          item.group && item.group !== items[index - 1]?.group ? (
            <li
              key={`group:${item.group}`}
              role="presentation"
              className="wiki-pick__group"
            >
              {item.group}
            </li>
          ) : null;
        return [
          heading,
          <li
            key={item.key}
            id={optionId(index)}
            role="option"
            aria-selected={index === active}
            className="wiki-pick__item"
            data-kind={item.kind}
            onMouseDown={(event) => event.preventDefault()}
            onMouseMove={() => index !== active && onActive?.(index)}
            onClick={() => onPick(item)}
            onKeyDown={(event) => {
              if (event.key === "Enter") onPick(item);
            }}
          >
            <span className="wiki-pick__icon" aria-hidden="true">
              {item.kind === "scenario" ? (
                item.isProven ? (
                  <Icon name="check" size={16} />
                ) : (
                  <Dot tone="warn" open />
                )
              ) : item.kind === "record" && item.lifecycle ? (
                <Dot tone={lifecycleTone(item.lifecycle)} />
              ) : (
                <Icon name={KIND_ICON[item.kind]} size={16} />
              )}
            </span>
            <span className="wiki-pick__main">
              <span className="wiki-pick__title">
                {item.title}
                {item.eyebrow && item.kind !== "scenario" ? (
                  <span className="wiki-pick__eyebrow">{item.eyebrow}</span>
                ) : null}
              </span>
              <span className="wiki-pick__sub">{item.sub}</span>
            </span>
            <span className="wiki-pick__meta">
              {item.proven && item.proven.total
                ? `${item.proven.proven}/${item.proven.total}`
                : item.kind === "scenario"
                  ? t(
                      item.isProven
                        ? "ui.wiki-src-themes-editor.picker-proven"
                        : "ui.wiki-src-themes-editor.picker-not-proven",
                    )
                  : item.lifecycle
                    ? lifecycle(item.lifecycle)
                    : null}
            </span>
          </li>,
        ];
      })}
      {more > 0 ? (
        <li role="presentation" className="wiki-pick__more">
          {t("ui.wiki-src-themes-editor.picker-n-more-type-narrow", {
            n: more,
          })}
        </li>
      ) : null}
    </ul>
  );
}

const FIND_KEY: Record<PickKind, string> = {
  page: "ui.wiki-src-themes-editor.picker-find-page",
  record: "ui.wiki-src-themes-editor.picker-find-record",
  scenario: "ui.wiki-src-themes-editor.picker-find-scenario",
  term: "ui.wiki-src-themes-editor.picker-find-term",
  mention: "ui.wiki-src-themes-editor.picker-find-record",
};

const TAB_KINDS = ["page", "record", "scenario", "term"] as const;
const KIND_LABEL: Record<(typeof TAB_KINDS)[number], string> = {
  page: "ui.wiki-src-themes-editor.picker-wiki-page",
  record: "ui.wiki-src-themes-editor.picker-record",
  scenario: "ui.wiki-src-themes-editor.picker-scenario",
  term: "ui.wiki-src-themes-editor.picker-glossary-term",
};

const IS_MAC =
  typeof navigator !== "undefined" &&
  /Mac|iP(hone|ad)/.test(navigator.platform);

/** The kind an editor shortcut asks for: ⌘K page, ⇧⌘K record, ⌥⌘K scenario, ⇧⌘G term. */
export function kindOfShortcut(event: KeyboardEvent): PickKind | null {
  const mod = IS_MAC ? event.metaKey : event.ctrlKey;
  if (!mod) return null;
  const key = event.key.toLowerCase();
  if (key === "k" && event.altKey) return "scenario";
  if (key === "k" && event.shiftKey) return "record";
  if (key === "k") return "page";
  if (key === "g" && event.shiftKey) return "term";
  return null;
}

function shortcutLabel(kind: PickKind): string {
  const mod = IS_MAC ? "⌘" : "Ctrl+";
  if (kind === "scenario") return `${IS_MAC ? "⌥" : "Alt+"}${mod}K`;
  if (kind === "record") return `${IS_MAC ? "⇧" : "Shift+"}${mod}K`;
  if (kind === "term") return `${IS_MAC ? "⇧" : "Shift+"}${mod}G`;
  return `${mod}K`;
}

/** Space between the selection and the popover, in px; matches --t-space-sm. */
const GAP = 8;

type PopoverProps = {
  kind: PickKind;
  /** Switches the kind from the tabs at the top (the toolbar's one Link button). */
  onKind?: (kind: PickKind) => void;
  /** The selection or control the popover stands under. */
  anchor: DOMRect;
  initialQuery?: string;
  /** Full width at the bottom, above the editing toolbar (a phone). */
  sheet?: boolean;
  onPick: (item: PickItem) => void;
  onClose: () => void;
};

/** The picker in its own popover, with a search field that holds the focus. */
export function PickerPopover({
  kind,
  onKind,
  anchor,
  initialQuery = "",
  sheet,
  onPick,
  onClose,
}: PopoverProps) {
  const { t } = useText();
  const [query, setQuery] = useState(initialQuery);
  const [active, setActive] = useState(0);
  const wiki = useWiki();
  const labels = usePickLabels();
  const found = useMemo(
    () => pickItems(wiki, kind, query, labels),
    [wiki, kind, query, labels],
  );
  const items = useMemo(() => grouped(found.items), [found]);
  const current = items.length ? Math.min(active, items.length - 1) : undefined;
  const field = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const listId = useId();
  const optionId = (index: number) => `${listId}-${index}`;
  const [style, setStyle] = useState<CSSProperties>({ opacity: 0 });

  useLayoutEffect(() => {
    const el = box.current;
    if (!el || sheet) {
      setStyle({});
      return;
    }
    const width = el.offsetWidth;
    const height = el.offsetHeight;
    const left = Math.max(
      GAP,
      Math.min(anchor.left, window.innerWidth - width - GAP),
    );
    const below = anchor.bottom + GAP;
    const top =
      below + height > window.innerHeight - GAP
        ? Math.max(GAP, anchor.top - GAP - height)
        : below;
    setStyle({ left, top });
  }, [anchor, sheet, items.length]);

  useEffect(() => {
    const el = field.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    el.setAttribute("role", "combobox");
    el.setAttribute("aria-controls", listId);
    el.setAttribute("aria-expanded", "true");
    el.setAttribute("aria-autocomplete", "list");
  }, [listId]);
  useEffect(() => {
    const el = field.current;
    if (!el) return;
    if (current !== undefined)
      el.setAttribute("aria-activedescendant", `${listId}-${current}`);
    else el.removeAttribute("aria-activedescendant");
  }, [current, listId]);

  const onKey = useEffectEvent((event: KeyboardEvent) => {
    const count = Math.max(1, items.length);
    // The editor's shortcuts switch the tab while the picker is open.
    const switched = onKind ? kindOfShortcut(event) : null;
    if (switched) {
      event.preventDefault();
      event.stopPropagation();
      onKind?.(switched);
      setActive(0);
      field.current?.focus({ preventScroll: true });
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onClose();
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive(((current ?? -1) + 1) % count);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive(((current ?? 0) - 1 + count) % count);
    } else if (event.key === "Enter" && current !== undefined) {
      event.preventDefault();
      onPick(items[current]);
    }
  });
  const onOutside = useEffectEvent(() => onClose());
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const onDown = (event: PointerEvent) => {
      if (!el.contains(event.target as Node)) onOutside();
    };
    el.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onDown, true);
    return () => {
      el.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onDown, true);
    };
  }, []);

  return createPortal(
    <div
      ref={box}
      className="wiki-pick wiki-pick--popover"
      data-sheet={sheet || undefined}
      role="dialog"
      aria-label={t(FIND_KEY[kind])}
      style={style}
    >
      {onKind && kind !== "mention" ? (
        <Tabs
          className="wiki-pick__kinds"
          label={t("ui.wiki-src-themes-editor.picker-link")}
          value={kind}
          onValueChange={(next) => {
            onKind(next);
            setActive(0);
          }}
          items={TAB_KINDS.map((tab) => ({
            value: tab,
            label: (
              <span className="wiki-pick__kind" title={shortcutLabel(tab)}>
                {t(KIND_LABEL[tab])}
              </span>
            ),
          }))}
        />
      ) : null}
      <SearchField
        ref={field}
        label={t(FIND_KEY[kind])}
        placeholder={t(FIND_KEY[kind])}
        value={query}
        onValueChange={(value) => {
          setQuery(value);
          setActive(0);
        }}
      />
      <PickerList
        id={listId}
        items={items}
        active={current}
        optionId={optionId}
        label={t(FIND_KEY[kind])}
        onActive={setActive}
        onPick={onPick}
        more={found.total - found.items.length}
      />
    </div>,
    document.body,
  );
}

/** The picker under the caret while `[[` or `@` is typed; BlockNote drives its keys. */
export function makeInlinePicker(label: string, sheet: () => boolean) {
  return function InlinePicker({
    items,
    selectedIndex,
    onItemClick,
  }: {
    items: PickItem[];
    selectedIndex: number | undefined;
    onItemClick?: (item: PickItem) => void;
  }) {
    const list = (
      <div
        className="wiki-pick wiki-pick--inline"
        data-sheet={sheet() || undefined}
      >
        <PickerList
          id="bn-suggestion-menu"
          items={items}
          active={selectedIndex}
          optionId={(index) => `bn-suggestion-menu-item-${index}`}
          label={label}
          onPick={(item) => onItemClick?.(item)}
        />
      </div>
    );
    return sheet() ? createPortal(list, document.body) : list;
  };
}

/** Group headings of the picker in the active language. */
export function usePickLabels(): PickLabels {
  const { t } = useText();
  const wiki = useWiki();
  return useMemo(
    () => ({
      category: (key: string) =>
        wiki.categories.find((category) => category.key === key)?.label ?? key,
      records: t("ui.wiki-src-themes-editor.picker-records"),
      scenarios: t("ui.wiki-src-themes-editor.picker-scenarios"),
    }),
    [t, wiki],
  );
}

export { grouped };
