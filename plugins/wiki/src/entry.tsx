/**
 * The wiki in Atlas, drawn with the FACET design system.
 *
 * The plugin's one entry, entered by the host: the area, the
 * catalogue tile, the search, the command, a settings page and the
 * conversation mode "edit wiki", reached only through `atlas`. The pages come
 * from `(atlas.data.section() as WikiSource | null)`; creating the first page runs this plugin's own flow
 * over `repo.*` on the broker, under this plugin's grant.
 *
 * @facet: customization/contributions/plugin-pages
 * @facet-role: related
 *
 * @facet: customization/documents/write-actions
 * @facet-role: primary
 */
import { useMemo, type ReactNode } from "react";
import { EmptyState, ListRow } from "@facet-tools/ui";
import {
  PluginHead,
  SettingsSection,
  useText,
} from "../../../frontend/src/plugin/components";
import { tx } from "../../../frontend/src/i18n";
import type { AtlasApi } from "../../../frontend/src/plugin/host";
import type { WikiSource } from "./source";
import { CallProvider } from "./bus";
import ConfluenceLive from "./confluence/ConfluenceLive";
import { ConfluenceSide } from "./confluence/side";
import { ConfluenceMark } from "./confluence/badge";
import { wikiTile } from "./catalog-tile";
import { buildWiki } from "./model/model";
import { wikiSearch } from "./search";
import { LayoutSetting } from "./themes/LayoutSetting";
import { buildView } from "./themes/view";
import { WikiThemes } from "./themes/WikiThemes";
import { VerbsProvider } from "./verbs";
import Create from "./wiki/Create";
import { WikiEmpty } from "./wiki/Empty";
import { monoText } from "./wiki/mono";
import type { Corpus } from "./wiki/citations";

/** The area this plugin registers; the host addresses it under the plugin's id. */
export const AREA = "wiki";

/**
 * What the area keeps: the place it shows (a page's path, a category's list,
 * or null for the wiki's start) and whether the first page is being written.
 * The layout the reader chose is not area state: it is the reader's, kept
 * across every place and tab (`themes/model.ts`).
 */
export type WikiState = {
  page: string | null;
  creating: boolean;
};

export function wikiState(page: string | null): WikiState {
  return { page, creating: false };
}

/**
 * The wiki area: the host's state of the wiki first (a Git failure, a checkout
 * nobody initialized, no wiki at all), then the wiki in the layout the reader
 * chose, Book or Panes.
 *
 * @facet: customization/documents/wiki-plugin
 * @facet-role: primary
 */
export function WikiPage({
  atlas,
  state,
  setState,
}: {
  atlas: AtlasApi;
  state: WikiState;
  setState: (next: WikiState) => void;
}) {
  const s = state;
  const { t: tt } = useText();
  const wiki: WikiSource | null = atlas.data.section() as WikiSource | null;
  const v = atlas.data.v;
  const model = useMemo(() => buildWiki(wiki), [wiki]);
  const k = useMemo<Corpus>(() => ({ v, wiki: model }), [v, model]);
  const rootLabel = tt("ui.wiki-src.entry-wiki");
  const view = useMemo(
    () => (model.present ? buildView(k, rootLabel) : null),
    [model.present, k, rootLabel],
  );
  const mount = (node: ReactNode) => (
    <VerbsProvider verbs={atlas.verbs}>
      <CallProvider call={atlas.bus.call}>{node}</CallProvider>
    </VerbsProvider>
  );
  if (model.gitError && model.pages.length === 0)
    return (
      <div
        className="t-page t-stack"
        style={{ gap: 20 }}
        data-testid="wiki-git-error"
      >
        <PluginHead icon="book" title="Wiki" count="—" />
        <EmptyState
          tone="error"
          icon="error"
          title={tx("ui.wiki-src.entry-wiki-repository-could-not-read")}
          body={<span className="t-mono t-wrap">{model.gitError}</span>}
        />
      </div>
    );
  if (model.initialization)
    return (
      <div
        className="t-page t-stack"
        style={{ gap: 20 }}
        data-testid="wiki-initialization"
      >
        <PluginHead icon="book" title="Wiki" count="—" />
        <EmptyState
          icon="book"
          title={tx("ui.wiki-src.entry-wiki-sub-repository-not-initialised")}
          body={
            <span className="t-stack" style={{ gap: 8 }}>
              <span>
                {monoText(
                  "ui.wiki-src.entry-checkout-path-recorded-git-index-missing",
                  { path: model.initialization.path },
                  ["path"],
                )}
              </span>
              <code className="t-mono t-wrap">
                {model.initialization.command}
              </code>
            </span>
          }
        />
      </div>
    );
  if (!model.present || !view) {
    if (s.creating)
      return (
        <div className="t-page" data-testid="wiki-create">
          <CallProvider call={atlas.bus.call}>
            <Create
              dir={model.dir || wiki?.dir || ""}
              onCancel={() => setState({ ...s, creating: false })}
            />
          </CallProvider>
        </div>
      );
    return (
      <WikiEmpty
        directory={model.dir || wiki?.dir || "docs/wiki"}
        onCreate={() => setState({ ...s, creating: true })}
        onImport={() => atlas.verbs.openArea(CONFLUENCE_AREA)}
      />
    );
  }
  // What the host measured about the wiki itself stands above every page of it.
  const notes =
    model.unversioned || model.gitError || model.configError ? (
      <div className="wiki-notes">
        {model.unversioned ? (
          <p className="t-meta" data-testid="wiki-unversioned">
            {tx("ui.wiki-src.entry-count-pages", { count: model.pages.length })}{" "}
            ·{" "}
            <span
              title={tx("ui.wiki-src.entry-dir-not-versioned-git", {
                dir: model.dir,
              })}
            >
              {tx("ui.wiki-src.entry-local-wiki-without-git-versioning")}
            </span>
          </p>
        ) : null}
        {model.gitError ? (
          <p
            className="t-bad t-mono t-wrap"
            role="alert"
            data-testid="wiki-git-error"
          >
            {tx("ui.wiki-src.entry-wiki-repository-could-not-read-reason", {
              reason: model.gitError,
            })}
          </p>
        ) : null}
        {model.configError ? (
          <p className="t-bad" role="alert">
            {monoText(
              "ui.wiki-src.entry-file-could-not-read-reason-until",
              { file: "wiki.yaml", reason: model.configError },
              ["file"],
            )}
          </p>
        ) : null}
      </div>
    ) : null;
  return mount(
    <WikiThemes
      wiki={view}
      place={s.page}
      onNavigate={(place) => atlas.verbs.openArea(AREA, place)}
      onAsk={(ask) => atlas.chat.ask(ask)}
      onOpenRecord={(id) => atlas.verbs.open(id)}
      notes={notes}
    />,
  );
}

/** The Confluence setup's area, addressed `/p/confluence-einrichten`. */
export const CONFLUENCE_AREA = "confluence-setup";

/**
 * The settings page: where the wiki lives, what the host read of it, and the
 * door to the Confluence setup.
 *
 * @facet: customization/documents/wiki-plugin
 * @facet-role: related
 */
function WikiSettings({ atlas }: { atlas: AtlasApi }) {
  const wiki = atlas.data.section() as WikiSource | null;
  const model = buildWiki(wiki);
  return (
    <SettingsSection
      title="Wiki"
      sub={tx("ui.wiki-src.entry-pages-beside-registry")}
    >
      <div className="t-stack" data-testid="wiki-settings">
        <ListRow
          title={tx("ui.wiki-src.entry-directory")}
          trail={
            <span className="t-mono">
              {model.dir || wiki?.dir || "docs/wiki"}
            </span>
          }
        />
        <LayoutSetting />
        <ListRow
          title={tx("ui.wiki-src.entry-pages")}
          trail={
            model.present
              ? String(model.pages.length)
              : tx("ui.wiki-src.entry-no-wiki-project")
          }
        />
        {wiki?.unversioned ? (
          <ListRow title={tx("ui.wiki-src.entry-not-versioned")} trail="git" />
        ) : null}
        <ListRow
          title={tx("ui.wiki-src.entry-set-up-confluence")}
          trail={<ConfluenceMark />}
          onClick={() => atlas.verbs.openArea(CONFLUENCE_AREA)}
        />
      </div>
    </SettingsSection>
  );
}

/**
 * What the "edit wiki" mode tells the companion. The model reads it, not the
 * reader, so it is English like the rest of the companion's instructions.
 */
export const EDIT_WIKI_PROMPT =
  'The reader chose "Edit wiki". They want a page of the project\'s wiki changed or written. ' +
  "You cannot write files from here. Find the page, or where a new one belongs, and answer with " +
  "its path and the complete new text as Markdown, so the change can be applied as it stands. " +
  "Cite the records and files the text rests on.";

/**
 * The entry point, with the signature ADR-0001 names: it takes `atlas`
 * and returns nothing. The door into the wiki is the host's navigation entry,
 * so no `header.action` is mounted here.
 *
 * @facet: customization/contributions/plugin-pages
 * @facet-role: related
 *
 * @facet: customization/documents/wiki-plugin
 * @facet-role: primary
 */
export default function wikiEntry(atlas: AtlasApi): void {
  atlas.tiles.register(
    "wiki",
    wikiTile(
      (address) => atlas.verbs.openArea(AREA, address),
      () => atlas.data.section() as WikiSource | null,
    ),
  );
  atlas.search.register(
    "wiki",
    wikiSearch(
      () => atlas.data.section() as WikiSource | null,
      // A hit names the page by its host address; the reader addresses a page by its
      // path, so the hit lands at the address the page's own links use.
      (address) =>
        atlas.verbs.openArea(
          AREA,
          buildWiki(atlas.data.section() as WikiSource | null).byAddress(
            address,
          )?.path ?? address,
        ),
    ),
  );
  atlas.areas.register(
    AREA,
    ({ state, setState }) => (
      <WikiPage atlas={atlas} state={state as WikiState} setState={setState} />
    ),
    {
      initial: (arg) => wikiState(arg),
      place: (state) => (state as WikiState).page,
    },
  );
  // Confluence setup, opened from the wiki's settings page: an area of its own,
  // so it has an address and the back step returns to the settings.
  atlas.areas.register(CONFLUENCE_AREA, () => (
    <ConfluenceLive onDismiss={() => atlas.verbs.closeArea()} />
  ));
  // The Confluence card: the state line, the check that asks
  // the host, and the door to the setup.
  atlas.settings.register({
    id: "documentation",
    group: "Plugins",
    title: tx("ui.wiki-src.entry-documentation"),
    subtitle: tx("ui.wiki-src.entry-confluence"),
    keywords: tx(
      "ui.wiki-src.entry-confluence-sync-mirror-atlassian-import-origin",
    ),
    render: () => <ConfluenceSide atlas={atlas} />,
  });
  atlas.settings.register({
    id: "wiki",
    group: "Plugins",
    title: "Wiki",
    subtitle: tx("ui.wiki-src.entry-pages-beside-registry"),
    keywords: tx("ui.wiki-src.entry-wiki-pages-docs"),
    render: () => <WikiSettings atlas={atlas} />,
  });
  atlas.chat.mode("wiki", {
    label: tx("ui.wiki-src.entry-edit-wiki"),
    systemPrompt: EDIT_WIKI_PROMPT,
  });
  atlas.commands.register({
    command: "/wiki",
    argument: tx("ui.wiki-src.entry-title-path"),
    purpose: tx("ui.wiki-src.entry-open-wiki-page"),
    group: "Wiki",
    run: (argument) => {
      const arg = argument.trim();
      if (!arg) return atlas.verbs.openArea(AREA, null);
      const source = atlas.data.section() as WikiSource | null;
      const needle = arg.toLowerCase();
      const hits = source
        ? buildWiki(source).pages.filter(
            (p) =>
              p.address.toLowerCase() === needle ||
              p.path.toLowerCase() === needle ||
              p.title.toLowerCase() === needle,
          )
        : [];
      atlas.verbs.openArea(AREA, hits.length === 1 ? hits[0].path : arg);
    },
  });
}
