/**
 * The slim bar that stands in the wiki bar's place while a page is edited: leave,
 * the page and whether it has unsaved changes, the reference buttons, the commands
 * view, the markdown source, and Save.
 *
 * @facet: customization/documents/wiki-plugin
 * @facet-role: related
 */

import { useText } from "../../../../frontend/src/plugin/components";
import type { ReactNode } from "react";
import { Button, Dot, IconButton } from "@facet-tools/ui";

import type { PickKind } from "./picker";

export function EditBar({
  title,
  dirty,
  saving,
  canSave,
  source,
  narrow,
  onCancel,
  onSave,
  onSource,
  onPick,
  onCommands,
  tools,
}: {
  title: string;
  dirty: boolean;
  saving: boolean;
  /** False while there is nothing to save: Save stays visible, says why, and does nothing. */
  canSave: boolean;
  source: boolean;
  narrow: boolean;
  onCancel: () => void;
  onSave: () => void;
  onSource: () => void;
  onPick: (kind: PickKind, from: HTMLElement) => void;
  onCommands: (from: HTMLElement) => void;
  /** The layout switch, where the edit bar stands in the layout's own bar (Book). */
  tools?: ReactNode;
}) {
  const { t } = useText();
  return (
    <div className="wiki-editbar" data-narrow={narrow || undefined}>
      <div className="wiki-editbar__start">
        <Button
          variant="quiet"
          size={narrow ? "small" : "default"}
          data-wiki="cancel"
          onClick={onCancel}
        >
          {t("ui.wiki-src-themes.editbar-cancel")}
        </Button>
      </div>
      <p className="wiki-editbar__state" aria-live="polite">
        {narrow ? null : (
          <span className="wiki-editbar__title">
            <span className="wiki-editbar__label">
              {t("ui.wiki-src-themes.editbar-editing")}
            </span>
            {title}
          </span>
        )}
        <span className="wiki-editbar__dirty" data-dirty={dirty || undefined}>
          {dirty ? (
            <>
              <Dot tone="warn" />
              {t("ui.wiki-src-themes.editbar-unsaved-changes")}
            </>
          ) : null}
        </span>
      </p>
      <div className="wiki-editbar__end">
        {narrow || source ? null : (
          <span className="wiki-editbar__picks">
            <Button
              variant="quiet"
              icon="link"
              data-pick="link"
              title={t("ui.wiki-src-themes.editbar-page-k-record-k-scenario-k")}
              onMouseDown={(event) => event.preventDefault()}
              onClick={(event) =>
                onPick("page", event.currentTarget as HTMLElement)
              }
            >
              {t("ui.wiki-src-themes.editbar-link")}
            </Button>
            <span className="wiki-editbar__rule" aria-hidden="true" />
          </span>
        )}
        {source ? null : (
          <IconButton
            variant="quiet"
            icon="keyboard"
            label={t("ui.wiki-src-themes.editbar-commands")}
            data-commands-toggle=""
            onMouseDown={(event) => event.preventDefault()}
            onClick={(event) => onCommands(event.currentTarget as HTMLElement)}
          />
        )}
        <Button
          variant="quiet"
          size={narrow ? "small" : "default"}
          icon="code"
          pressed={source}
          data-wiki="source"
          onClick={onSource}
        >
          {t("ui.wiki-src-themes.editbar-markdown")}
        </Button>
        {tools}
        <Button
          variant="primary"
          size={narrow ? "small" : "default"}
          loading={saving}
          disabledReason={
            canSave
              ? undefined
              : t("ui.wiki-src-themes.editbar-no-changes-save")
          }
          data-wiki="save"
          onClick={onSave}
        >
          {t("ui.wiki-src-themes.editbar-save")}
        </Button>
      </div>
    </div>
  );
}
