/**
 * The wiki before its first page: where the pages will live, the door to write
 * the first one, and the door to bring pages over from Confluence.
 *
 * @facet: customization/documents/wiki-plugin
 * @facet-role: related
 */

import { Button, EmptyState } from "@facet-tools/ui";
import {
  PluginHead,
  useText,
} from "../../../../frontend/src/plugin/components";

export function WikiEmpty({
  directory,
  onCreate,
  onImport,
}: {
  directory: string;
  onCreate: () => void;
  onImport: () => void;
}) {
  const { t } = useText();
  return (
    <div
      className="t-page t-stack"
      style={{ gap: 20 }}
      data-testid="wiki-empty"
    >
      <PluginHead icon="book" title="Wiki" count="0" />
      <EmptyState
        icon="book"
        title={t("ui.wiki-src-wiki.empty-no-page-yet")}
        body={
          <>
            {t("ui.wiki-src-wiki.empty-pages-live-markdown-under")}
            <span className="t-mono">{directory}</span>
            {t("ui.wiki-src-wiki.empty-versioned-code")}
          </>
        }
        action={
          <>
            <Button variant="primary" icon="plus" onClick={onCreate}>
              {t("ui.wiki-src-wiki.empty-create-first-page")}
            </Button>
            <Button icon="download" onClick={onImport}>
              {t("ui.wiki-src-wiki.empty-import-confluence")}
            </Button>
          </>
        }
      />
    </div>
  );
}
