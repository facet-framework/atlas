/**
 * The quiet Layout control in the wiki bar: an icon button with a small menu of the
 * two layouts, each with a pictogram of its shape.
 *
 * @facet: customization/documents/wiki-plugin
 * @facet-role: related
 */

import { useText } from "../../../../frontend/src/plugin/components";
import { useRef } from "react";
import {
  IconButton,
  Menu,
  useMenuTrigger,
  useOutsidePress,
} from "@facet-tools/ui";

import { THEMES, type WikiTheme } from "./model";

/** A tiny drawing of the layout: a book's column and margin, or three panes. */
function Pictogram({ theme }: { theme: WikiTheme }) {
  return (
    <svg
      className="wiki-layout__picto"
      viewBox="0 0 28 20"
      width="28"
      height="20"
      aria-hidden="true"
    >
      <rect x="0.5" y="0.5" width="27" height="19" rx="3" />
      {theme === "book" ? (
        <>
          <path d="M5 5h11M5 8h11M5 11h11M5 14h8" />
          <path className="wiki-layout__accent" d="M20 5h4M20 9h4" />
        </>
      ) : (
        <>
          <path d="M9.5 1v18M18.5 1v18" />
          <path className="wiki-layout__accent" d="M21 5h4M21 8h4M21 11h3" />
        </>
      )}
    </svg>
  );
}

export function LayoutMenu({
  theme,
  open,
  onOpenChange,
  onTheme,
}: {
  theme: WikiTheme;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onTheme: (theme: WikiTheme) => void;
}) {
  const { t } = useText();
  const box = useRef<HTMLSpanElement>(null);
  const keys = useMenuTrigger(open, () => onOpenChange(!open));
  const pressingRef = useOutsidePress(open, box, () => onOpenChange(false));
  return (
    <span
      ref={box}
      className="wiki-layout"
      onPointerDown={() => {
        pressingRef.current = true;
      }}
      onPointerUp={() => {
        pressingRef.current = false;
      }}
    >
      <IconButton
        icon="layers"
        variant="quiet"
        label={t("ui.wiki-src-themes.layoutmenu-layout")}
        aria-haspopup="menu"
        aria-expanded={open}
        data-wiki="layout"
        onClick={keys.onClick}
        onKeyDown={keys.onKeyDown}
      />
      {open ? (
        <Menu
          label={t("ui.wiki-src-themes.layoutmenu-layout")}
          className="wiki-layout__menu"
          openFocus={keys.focus}
          onClose={() => onOpenChange(false)}
          groups={[
            {
              label: t("ui.wiki-src-themes.layoutmenu-layout"),
              select: "single",
              items: THEMES.map((key) => ({
                key,
                checked: key === theme,
                label: (
                  <span className="wiki-layout__item">
                    <Pictogram theme={key} />
                    {t(
                      key === "book"
                        ? "ui.wiki-src-themes.layoutmenu-book"
                        : "ui.wiki-src-themes.layoutmenu-panes",
                    )}
                  </span>
                ),
                onSelect: () => {
                  onOpenChange(false);
                  onTheme(key);
                },
              })),
            },
          ]}
        />
      ) : null}
    </span>
  );
}
