/**
 * The layout choice on the wiki's settings page: the same choice as the Layout
 * menu in the wiki bar, kept in the same place, so either one changes both.
 *
 * @facet: customization/documents/wiki-plugin
 * @facet-role: related
 */

import { useText } from "../../../../frontend/src/plugin/components";
import { ListRow, Segment } from "@facet-tools/ui";

import { THEMES, useTheme, type WikiTheme } from "./model";

export function LayoutSetting() {
  const { t } = useText();
  const [theme, setTheme] = useTheme();
  return (
    <ListRow
      title={t("ui.wiki-src-themes.layoutsetting-layout")}
      data-testid="wiki-layout-setting"
      trail={
        <Segment<WikiTheme>
          label={t("ui.wiki-src-themes.layoutsetting-layout")}
          value={theme}
          onValueChange={setTheme}
          options={THEMES.map((key) => ({
            value: key,
            label: t(
              key === "book"
                ? "ui.wiki-src-themes.layoutsetting-book"
                : "ui.wiki-src-themes.layoutsetting-panes",
            ),
          }))}
        />
      }
    />
  );
}
