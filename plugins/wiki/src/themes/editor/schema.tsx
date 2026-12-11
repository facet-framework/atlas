/**
 * The editor's schema: BlockNote's text blocks, plus the wiki's own pieces. Atlas
 * references are inline chips (page, record, scenario, term); a callout, an
 * `atlas` embed and a raw block (markdown BlockNote cannot carry) are blocks. The embed keeps its YAML verbatim and is not edited
 * here: the editor shows what it selects, the page draws it.
 *
 * @facet: customization/documents/wiki-plugin
 * @facet-role: related
 */

import {
  BlockNoteSchema,
  defaultBlockSpecs,
  defaultInlineContentSpecs,
  defaultStyleSpecs,
} from "@blocknote/core";
import {
  createReactBlockSpec,
  createReactInlineContentSpec,
} from "@blocknote/react";
import { Dot, Icon } from "@facet-tools/ui";

import aliases from "../../../internal/wiki/locales/de.json";
import { WikiAddress } from "../../model/address";
import { embedRecordOf, hrefOf, type AtlasRef } from "../markdown";
import { scenarioTitle } from "../picker";
import { pageByAddress, wikiRecord, wikiScenario } from "../view";
import { RefView } from "./chips";
import { editorRawHint, editorWiki } from "./current";
import { RawView } from "./raw";

const pageExists = (path: string) => {
  const wiki = editorWiki();
  return !!wiki && !!pageByAddress(wiki, WikiAddress(path));
};
const recordOf = (id: string) => {
  const wiki = editorWiki();
  return wiki ? wikiRecord(wiki, id) : undefined;
};
const scenarioOf = (record: string, scenario: string) => {
  const wiki = editorWiki();
  return wiki ? wikiScenario(wiki, record, scenario) : undefined;
};
/** The `component:` key of an embed's YAML, in English or in its legacy spelling. */
const COMPONENT_KEY = new RegExp(
  `^\\s*(?:component|${aliases.selectors.component})\\s*:\\s*(\\S+)`,
  "m",
);
/** The `component:` an embed's YAML names. */
export const componentOf = (yaml: string) =>
  COMPONENT_KEY.exec(yaml)?.[1] ?? "";

const label = { default: "" } as const;

export const WikiLink = createReactInlineContentSpec(
  {
    type: "wikiLink",
    propSchema: { path: { default: "" }, label },
    content: "none",
  },
  {
    render: ({ inlineContent }) => (
      <RefView
        kind="page"
        broken={!pageExists(inlineContent.props.path)}
        label={inlineContent.props.label}
      />
    ),
    toExternalHTML: ({ inlineContent }) => (
      <a href={hrefOf({ kind: "wiki", path: inlineContent.props.path })}>
        {inlineContent.props.label}
      </a>
    ),
  },
);

export const RecordLink = createReactInlineContentSpec(
  {
    type: "recordLink",
    propSchema: { id: { default: "" }, label },
    content: "none",
  },
  {
    render: ({ inlineContent }) => (
      <RefView
        kind="record"
        label={inlineContent.props.label}
        record={recordOf(inlineContent.props.id)}
      />
    ),
    toExternalHTML: ({ inlineContent }) => (
      <a href={hrefOf({ kind: "record", id: inlineContent.props.id })}>
        {inlineContent.props.label}
      </a>
    ),
  },
);

export const ScenarioLink = createReactInlineContentSpec(
  {
    type: "scenarioLink",
    propSchema: { record: { default: "" }, scenario: { default: "" }, label },
    content: "none",
  },
  {
    render: ({ inlineContent }) => {
      const { record, scenario } = inlineContent.props;
      return (
        <RefView
          kind="scenario"
          label={inlineContent.props.label}
          scenario={scenarioOf(record, scenario)}
          recordId={record}
        />
      );
    },
    toExternalHTML: ({ inlineContent }) => (
      <a
        href={hrefOf({
          kind: "promise",
          record: inlineContent.props.record,
          scenario: inlineContent.props.scenario,
        })}
      >
        {inlineContent.props.label}
      </a>
    ),
  },
);

export const TermLink = createReactInlineContentSpec(
  {
    type: "termLink",
    propSchema: { term: { default: "" }, label },
    content: "none",
  },
  {
    render: ({ inlineContent }) => (
      <RefView kind="term" label={inlineContent.props.label} />
    ),
    toExternalHTML: ({ inlineContent }) => (
      <a href={hrefOf({ kind: "term", term: inlineContent.props.term })}>
        {inlineContent.props.label}
      </a>
    ),
  },
);

export const Callout = createReactBlockSpec(
  {
    type: "callout",
    propSchema: { tone: { default: "info", values: ["info", "warn"] } },
    content: "inline",
  },
  {
    render: ({ block, contentRef }) => (
      <div className="wiki-ed-callout" data-tone={block.props.tone}>
        <span className="wiki-ed-callout__icon" contentEditable={false}>
          <Icon
            name={block.props.tone === "warn" ? "warning" : "info"}
            size={20}
          />
        </span>
        <div ref={contentRef} className="wiki-ed-callout__text" />
      </div>
    ),
  },
);

export const AtlasEmbed = createReactBlockSpec(
  {
    type: "atlasEmbed",
    propSchema: { yaml: { default: "" } },
    content: "none",
  },
  {
    render: ({ block }) => {
      const yaml = block.props.yaml;
      const id = embedRecordOf(yaml);
      const record = id ? recordOf(id) : undefined;
      return (
        <figure className="wiki-ed-embed" contentEditable={false}>
          <figcaption className="wiki-ed-embed__head">
            <Icon name="checkUnderline" size={16} />
            <span className="wiki-ed-embed__id">
              {componentOf(yaml)}
              {id ? ` · ${id}` : ""}
            </span>
            {record && record.total ? (
              <span className="wiki-ed-embed__ratio">
                {record.proven}/{record.total}
              </span>
            ) : null}
          </figcaption>
          {record ? (
            <ol className="wiki-ed-embed__list">
              {record.scenarios.map((scenario) => (
                <li key={scenario.id} data-proven={scenario.proven}>
                  {scenario.proven ? (
                    <Icon name="check" size={14} />
                  ) : (
                    <Dot tone="warn" open />
                  )}
                  {scenarioTitle(scenario.id)}
                </li>
              ))}
            </ol>
          ) : (
            <pre className="wiki-ed-embed__yaml">{yaml}</pre>
          )}
        </figure>
      );
    },
  },
);

/** A block BlockNote cannot carry as written (see `convert.ts`): kept verbatim, read-only. */
export const RawMarkdown = createReactBlockSpec(
  {
    type: "rawMarkdown",
    propSchema: { source: { default: "" } },
    content: "none",
  },
  {
    render: ({ block }) => (
      <RawView source={block.props.source} hint={editorRawHint()} />
    ),
  },
);

/* The schema keeps the text blocks the wiki can render and drops the rest
   (media, toggles, check lists), so the slash menu never offers what the page
   cannot show. */
const {
  paragraph,
  heading,
  bulletListItem,
  numberedListItem,
  codeBlock,
  table,
  quote,
} = defaultBlockSpecs;

export const schema = BlockNoteSchema.create({
  blockSpecs: {
    paragraph,
    heading,
    bulletListItem,
    numberedListItem,
    codeBlock,
    table,
    quote,
    callout: Callout(),
    atlasEmbed: AtlasEmbed(),
    rawMarkdown: RawMarkdown(),
  },
  inlineContentSpecs: {
    ...defaultInlineContentSpecs,
    wikiLink: WikiLink,
    recordLink: RecordLink,
    scenarioLink: ScenarioLink,
    termLink: TermLink,
  },
  styleSpecs: {
    bold: defaultStyleSpecs.bold,
    italic: defaultStyleSpecs.italic,
    code: defaultStyleSpecs.code,
  },
});

export type WikiEditorType = typeof schema.BlockNoteEditor;
export type WikiEditorBlock = typeof schema.Block;
export type WikiPartialBlock = typeof schema.PartialBlock;

/** The chip an Atlas reference is drawn as in the editor. */
export function chipOf(ref: AtlasRef, text: string) {
  switch (ref.kind) {
    case "wiki":
      return {
        type: "wikiLink" as const,
        props: { path: ref.path, label: text },
      };
    case "record":
      return {
        type: "recordLink" as const,
        props: { id: ref.id, label: text },
      };
    case "promise":
      return {
        type: "scenarioLink" as const,
        props: { record: ref.record, scenario: ref.scenario, label: text },
      };
    case "term":
      return {
        type: "termLink" as const,
        props: { term: ref.term, label: text },
      };
  }
}
