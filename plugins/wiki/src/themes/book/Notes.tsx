/**
 * The Book's marginalia: the inline mentions in the text and the note each one has
 * in the margin (or, on a phone, as a footnote after its paragraph).
 *
 * @facet: customization/documents/wiki-plugin
 * @facet-role: related
 */

import { Fragment, type MouseEvent, type ReactNode } from "react";
import { Button, Dot, Icon, Meter } from "@facet-tools/ui";

import { useLifecycleLabel } from "../../../../../frontend/src/plugin/components";
import Reference from "../../wiki/Reference";
import { STATUS_TONE, lifecycleTone, marked } from "../model";
import {
  useWiki,
  wikiRecord,
  wikiScenario,
  type Rec,
  type RecordScenario,
  type ViewInline,
} from "../view";
import { useBook } from "./context";
import { noteIdOf, provenOf, stepsOf, type BookNote } from "./model";

/** "3/4" in tabular figures; the ratio a record link carries in the text. */
function Ratio({ record }: { record: Rec }) {
  const { proven, total } = provenOf(record);
  if (!total) return null;
  return (
    <span className="book-ratio" data-full={proven === total || undefined}>
      {proven}/{total}
    </span>
  );
}

/** One inline of a block, with its mention wired to its note. */
export function Inline({ inline }: { inline: ViewInline }) {
  const book = useBook();
  const wiki = useWiki();
  const id = noteIdOf(inline);
  const wire = id
    ? {
        "data-note": id,
        "data-active": book.activeNote === id || undefined,
        onMouseEnter: (event: MouseEvent<HTMLElement>) =>
          book.hover(id, event.currentTarget),
        onMouseLeave: () => book.hover(null),
        onFocus: (event: { currentTarget: HTMLElement }) =>
          book.hover(id, event.currentTarget),
        onBlur: () => book.hover(null),
      }
    : {};
  switch (inline.kind) {
    case "text":
      return <>{inline.text}</>;
    case "strong":
      return <strong>{inline.text}</strong>;
    case "em":
      return <em>{inline.text}</em>;
    case "code":
      return <code className="book-code-inline">{inline.text}</code>;
    case "link":
      return (
        <a
          href={inline.href}
          className="book-link"
          target="_blank"
          rel="noreferrer noopener"
        >
          {inline.text}
        </a>
      );
    case "unsafe":
      return (
        <span className="book-link book-link--unsafe" title={inline.href}>
          {inline.text}
        </span>
      );
    case "wiki": {
      if (!inline.path)
        return (
          <a
            href={`#${inline.target}`}
            className="book-mention book-mention--broken"
            data-dead=""
            title={inline.why}
            {...wire}
            onClick={(event) => {
              event.preventDefault();
              book.pin(id as string, event.currentTarget);
            }}
          >
            {inline.label}
            <Icon
              name="error"
              size={14}
              className="book-mention__mark"
              label={book.t("ui.wiki-src-themes-book.notes-broken-link")}
            />
          </a>
        );
      const path = inline.path;
      return (
        <a
          href={`#${inline.target}`}
          className="book-mention book-mention--page"
          {...wire}
          onClick={(event) => {
            event.preventDefault();
            book.go(path);
          }}
        >
          {inline.label}
        </a>
      );
    }
    case "dead":
      return (
        <button
          type="button"
          className="book-mention book-mention--broken"
          data-dead=""
          title={inline.why}
          {...wire}
          onClick={(event) => book.pin(id as string, event.currentTarget)}
        >
          {inline.label}
          <Icon
            name="error"
            size={14}
            className="book-mention__mark"
            label={book.t("ui.wiki-src-themes-book.notes-broken-link")}
          />
        </button>
      );
    case "ref":
      // A file, an anchor, a content kind or a role: Atlas's own jump.
      return (
        <Reference text={inline.label} target={inline.target} k={wiki.k} />
      );
    case "record": {
      const note = id as string;
      const record = wikiRecord(wiki, inline.id);
      return (
        <button
          type="button"
          className="book-mention book-mention--record"
          aria-expanded={book.expanded.has(note)}
          {...wire}
          onClick={(event) => {
            book.pin(note, event.currentTarget);
            book.toggle(note);
          }}
        >
          {inline.label}
          {record ? <Ratio record={record} /> : null}
        </button>
      );
    }
    case "scenario": {
      const note = id as string;
      const found = wikiScenario(wiki, inline.record, inline.scenario);
      return (
        <button
          type="button"
          className="book-mention book-mention--scenario"
          data-proven={found?.scenario.proven}
          aria-expanded={book.expanded.has(note)}
          {...wire}
          onClick={(event) => {
            book.pin(note, event.currentTarget);
            if (!book.expanded.has(note)) book.toggle(note);
          }}
        >
          <span className="book-mention__proof">
            {found?.scenario.proven ? (
              <Icon
                name="check"
                size={14}
                label={book.t("ui.wiki-src-themes-book.notes-proven")}
              />
            ) : (
              <Dot
                tone="warn"
                open
                role="img"
                aria-label={book.t("ui.wiki-src-themes-book.notes-not-proven")}
              />
            )}
          </span>
          {inline.label}
        </button>
      );
    }
    case "term":
      return (
        <button
          type="button"
          className="book-mention book-mention--term"
          {...wire}
          onClick={(event) => book.pin(id as string, event.currentTarget)}
        >
          {inline.label}
        </button>
      );
  }
}

/** The inlines of a paragraph, a list item or a callout. */
export function Inlines({ inlines }: { inlines: ViewInline[] }) {
  return (
    <>
      {inlines.map((inline, index) => (
        <Fragment key={index}>
          <Inline inline={inline} />
        </Fragment>
      ))}
    </>
  );
}

/** A Given/When/Then sentence with its keywords set in small capitals. */
export function Steps({ text }: { text: string }) {
  return (
    <>
      {stepsOf(text).map((step, index) => (
        <Fragment key={index}>
          {step.keyword ? (
            <span className="book-kw">{step.keyword}</span>
          ) : null}{" "}
          {step.clause}{" "}
        </Fragment>
      ))}
    </>
  );
}

/** The scenarios of a record, proven or not, as the embed and the record note show them. */
export function ScenarioList({
  scenarios,
  compact,
}: {
  scenarios: RecordScenario[];
  compact?: boolean;
}) {
  const { t } = useBook();
  return (
    <ol className="book-scenarios" data-compact={compact || undefined}>
      {scenarios.map((scenario) => (
        <li key={scenario.id} data-proven={scenario.proven}>
          <span className="book-scenarios__mark">
            {scenario.proven ? (
              <Icon name="check" size={compact ? 14 : 16} />
            ) : (
              <Dot tone="warn" open />
            )}
          </span>
          <span className="book-scenarios__text">
            {compact ? (
              scenario.id.replace(/-/g, " ")
            ) : (
              <Steps text={scenario.text} />
            )}
          </span>
          <span className="book-scenarios__state">
            {scenario.proven
              ? t("ui.wiki-src-themes-book.notes-proven")
              : t("ui.wiki-src-themes-book.notes-not-proven")}
          </span>
        </li>
      ))}
    </ol>
  );
}

/** The proven ratio of a record as a thin meter and a count. */
export function ProvenMeter({ record }: { record: Rec }) {
  const { t } = useBook();
  const { proven, total } = provenOf(record);
  if (!total) return null;
  const label = t("ui.wiki-src-themes-book.notes-p-n-proven", {
    p: proven,
    n: total,
  });
  return (
    <div className="book-proven">
      <Meter
        value={total ? proven / total : null}
        tone={proven === total ? "ok" : "warn"}
        thin
        label={label}
      />
      <span className="book-proven__count">{label}</span>
    </div>
  );
}

function Eyebrow({ kind, children }: { kind: string; children?: ReactNode }) {
  const { t } = useBook();
  return (
    <p className="book-note__eyebrow">
      <span>{t(kind)}</span>
      {children}
    </p>
  );
}

/** One note: a record, a term, a page preview or a broken link. */
export function NoteCard({ note }: { note: BookNote }) {
  const book = useBook();
  const lifecycle = useLifecycleLabel();
  const { t } = book;
  switch (note.kind) {
    case "record": {
      const { record } = note;
      const open = book.expanded.has(note.id);
      return (
        <>
          <Eyebrow kind="ui.wiki-src-themes-book.notes-record">
            <span className="book-note__state">
              <Dot tone={lifecycleTone(record.lifecycle)} />
              {lifecycle(record.lifecycle)}
            </span>
          </Eyebrow>
          <button
            type="button"
            className="book-note__id"
            onClick={() => book.openRecord(record.id)}
          >
            {record.id}
          </button>
          <p className="book-note__text">{record.summary}</p>
          <ProvenMeter record={record} />
          {record.scenarios.length ? (
            <button
              type="button"
              className="book-note__toggle"
              aria-expanded={open}
              onClick={() => book.toggle(note.id)}
            >
              {t("ui.wiki-src-themes-book.notes-scenarios")}
              <Icon name={open ? "chevronDown" : "chevronRight"} size={14} />
            </button>
          ) : null}
          {open && record.scenarios.length ? (
            <div className="book-note__more">
              <ScenarioList scenarios={record.scenarios} compact />
            </div>
          ) : null}
        </>
      );
    }
    case "term":
      return (
        <>
          <Eyebrow kind="ui.wiki-src-themes-book.notes-term" />
          <p className="book-note__title">{note.term.term}</p>
          <p className="book-note__text">{note.term.definition}</p>
        </>
      );
    case "page":
      return (
        <>
          <Eyebrow kind="ui.wiki-src-themes-book.notes-page">
            <span>{book.cat(note.page.category)}</span>
            {marked(note.page.status) ? (
              <span className="book-note__state">
                <Dot tone={STATUS_TONE[note.page.status]} />
                {book.status(note.page)}
              </span>
            ) : null}
          </Eyebrow>
          <button
            type="button"
            className="book-note__go"
            onClick={() => book.go(note.page.path)}
          >
            {note.page.title}
            <Icon name="forward" size={14} />
          </button>
          <p className="book-note__text">{note.page.excerpt}</p>
        </>
      );
    case "broken":
      return (
        <>
          <p className="book-note__eyebrow book-note__eyebrow--bad">
            <Icon name="error" size={14} />
            <span>{t("ui.wiki-src-themes-book.notes-broken-link")}</span>
          </p>
          <p className="book-note__title">{note.label}</p>
          {note.why ? <p className="book-note__text">{note.why}</p> : null}
          {note.path ? (
            <div className="book-note__actions">
              <Button
                size="small"
                icon="plus"
                onClick={() => book.edit(note.path ?? undefined)}
              >
                {t("ui.wiki-src-themes-book.notes-create-page")}
              </Button>
            </div>
          ) : null}
        </>
      );
  }
}
