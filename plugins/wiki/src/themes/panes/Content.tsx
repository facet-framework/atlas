/**
 * What a pane shows: the wiki index, a page, a record, a glossary term or a missing
 * page. The pane frame (header, width, spine, motion) is `Panes.tsx`; this file only
 * draws the reading surface inside it.
 *
 * Every link reports itself with a key (`opener`) so the pane it opens can mark it for
 * as long as that pane stays open.
 *
 * @facet: customization/documents/wiki-plugin
 * @facet-role: related
 */
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import {
  Badge,
  Button,
  Chip,
  Dot,
  Icon,
  IconButton,
  Meter,
  SearchField,
} from "@facet-tools/ui";
import { useLifecycleLabel } from "../../../../../frontend/src/plugin/components";
import { ConfluenceMark } from "../../confluence/badge";
import WikiEmbed from "../../wiki/Embed";
import Reference from "../../wiki/Reference";
import {
  brokenFrom,
  categorySeries,
  filterCounts,
  matchesFilter,
  newestFirst,
  useWiki,
  wikiPage,
  type PageFilter,
  type Wiki,
  mentionsOf,
  pageTarget,
  provenOf,
  usesOf,
  type PaneTarget,
} from "./model";
import { useCapped, usePaged } from "../capped";
import {
  ROWS_FIRST,
  folderLabel,
  useCategoryList,
  type SortKey,
} from "../category";
import { ARTICLE_ATTRIBUTE } from "../contract";
import { usePageLog, type Commit } from "../history";
import { STATUS_TONE, lifecycleTone, marked } from "../model";
import {
  backlinksIn,
  recordsOfPage,
  tocOfPage,
  wikiRecord,
  wikiScenario,
  wikiTerm,
  type Page,
  type PageStatus,
  type Rec,
  type ViewBlock,
  type ViewInline,
} from "../view";
import type { PanesText } from "./text";

export type Open = (target: PaneTarget, opener: string) => void;

export type ContentProps = {
  text: PanesText;
  open: Open;
  /** The key of the link whose pane is open right after this one. */
  activeLink?: string;
};

/** A page's status as a badge; a maintained or reviewed page needs none. */
export function StatusBadge({
  page,
  text,
}: {
  page: { status: PageStatus; rawStatus?: string };
  text: PanesText;
}) {
  if (!marked(page.status)) return null;
  return <Badge tone={STATUS_TONE[page.status]}>{text.status(page)}</Badge>;
}

export function CategoryMark({ category }: { category: string }) {
  const wiki = useWiki();
  return (
    <span
      className="pn-mark"
      aria-hidden="true"
      style={{ "--pn-mark": categorySeries(wiki, category) } as CSSProperties}
    />
  );
}

/** The page a dead `atlas:wiki/` link names, as a path to write it at. */
const pathOfAddress = (address: string) => {
  const rest = address.replace(/^wiki:/, "");
  return rest ? `${rest}.md` : null;
};

/* Inline text ------------------------------------------------------------------ */

function Inlines({
  inlines,
  prefix,
  ...ctx
}: ContentProps & { inlines: ViewInline[]; prefix: string }) {
  return (
    <>
      {inlines.map((inline, i) => (
        <InlineNode
          key={i}
          inline={inline}
          opener={`${prefix}.${i}`}
          {...ctx}
        />
      ))}
    </>
  );
}

function InlineNode({
  inline,
  opener,
  text,
  open,
  activeLink,
}: ContentProps & { inline: ViewInline; opener: string }) {
  const wiki = useWiki();
  const active = activeLink === opener;
  switch (inline.kind) {
    case "text":
      return <>{inline.text}</>;
    case "strong":
      return <strong>{inline.text}</strong>;
    case "em":
      return <em>{inline.text}</em>;
    case "code":
      return <code className="pn-code-inline">{inline.text}</code>;
    case "link":
      return (
        <a
          className="pn-weblink"
          href={inline.href}
          target="_blank"
          rel="noreferrer noopener"
        >
          {inline.text}
        </a>
      );
    case "unsafe":
      return (
        <span className="pn-weblink" data-unsafe="" title={inline.href}>
          {inline.text}
        </span>
      );
    case "wiki": {
      if (inline.path) {
        const path = inline.path;
        return (
          <button
            type="button"
            className="pn-link"
            data-active={active ? "" : undefined}
            onClick={() => open(pageTarget(wiki, path, inline.label), opener)}
          >
            {inline.label}
          </button>
        );
      }
      const path = pathOfAddress(inline.address);
      return (
        <button
          type="button"
          className="pn-link"
          data-broken=""
          data-dead=""
          data-active={active ? "" : undefined}
          title={
            inline.why ??
            text.t("ui.wiki-src-themes-panes.content-page-does-not-exist")
          }
          onClick={() =>
            path &&
            open({ kind: "missing", id: path, label: inline.label }, opener)
          }
        >
          {inline.label}
          <Icon name="warning" size={14} className="pn-link__icon" />
        </button>
      );
    }
    case "dead":
      return (
        <span
          className="pn-link"
          data-broken=""
          data-dead=""
          title={inline.why}
        >
          {inline.label}
          <Icon
            name="warning"
            size={14}
            className="pn-link__icon"
            label={text.t(
              "ui.wiki-src-themes-panes.content-page-does-not-exist",
            )}
          />
        </span>
      );
    case "ref":
      // A file, an anchor, a content kind or a role: Atlas's own jump.
      return (
        <Reference text={inline.label} target={inline.target} k={wiki.k} />
      );
    case "record": {
      const { proven, total } = provenOf(wiki, inline.id);
      return (
        <button
          type="button"
          className="pn-link pn-link--record"
          data-active={active ? "" : undefined}
          onClick={() => open({ kind: "record", id: inline.id }, opener)}
        >
          {inline.label}
          {total ? (
            <span
              className="pn-ratio"
              data-full={proven === total ? "" : undefined}
            >
              {proven}/{total}
            </span>
          ) : null}
        </button>
      );
    }
    case "scenario": {
      const found = wikiScenario(wiki, inline.record, inline.scenario);
      const proven = !!found?.scenario.proven;
      return (
        <button
          type="button"
          className="pn-link pn-link--scenario"
          data-active={active ? "" : undefined}
          onClick={() => open({ kind: "record", id: inline.record }, opener)}
        >
          {inline.label}
          <span
            className="pn-proof"
            data-proven={proven ? "" : undefined}
            role="img"
            aria-label={text.t(
              proven
                ? "ui.wiki-src-themes-panes.content-proven"
                : "ui.wiki-src-themes-panes.content-not-proven",
            )}
          >
            {proven ? <Icon name="check" size={14} /> : <Dot tone="plan" />}
          </span>
        </button>
      );
    }
    case "term": {
      const term = wikiTerm(wiki, inline.term);
      return (
        <span className="pn-term">
          <button
            type="button"
            className="pn-term__word"
            data-active={active ? "" : undefined}
            aria-describedby={`pn-term-${opener}`}
            onClick={() => open({ kind: "term", id: inline.term }, opener)}
          >
            {inline.label}
          </button>
          <span
            className="pn-term__tip"
            role="tooltip"
            id={`pn-term-${opener}`}
          >
            <span className="pn-term__name">{inline.term}</span>
            {term?.definition}
          </span>
        </span>
      );
    }
  }
}

/* Blocks ------------------------------------------------------------------------- */

function CodeBlock({
  code,
  language,
  text,
}: {
  code: string;
  language: string;
  text: PanesText;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <figure className="pn-codeblock">
      <figcaption className="pn-codeblock__bar">
        <span className="pn-codeblock__lang">{language}</span>
        <IconButton
          size="small"
          variant="quiet"
          icon={copied ? "check" : "copy"}
          label={
            copied
              ? text.t("ui.wiki-src-themes-panes.content-copied")
              : text.t("ui.wiki-src-themes-panes.content-copy")
          }
          onClick={() => {
            void navigator.clipboard?.writeText(code).catch(() => undefined);
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1600);
          }}
        />
      </figcaption>
      <pre className="pn-codeblock__pre">
        <code>{code}</code>
      </pre>
    </figure>
  );
}

export function ScenarioList({
  record,
  text,
}: {
  record: Rec;
  text: PanesText;
}) {
  return (
    <ul className="pn-scenarios">
      {record.scenarios.map((scenario) => (
        <li
          key={scenario.id}
          className="pn-scenario"
          data-proven={scenario.proven ? "" : undefined}
        >
          <Dot
            tone={scenario.proven ? "ok" : "neutral"}
            open={!scenario.proven}
          />
          <span className="pn-scenario__text">{scenario.text}</span>
          <span className="pn-scenario__state">
            {scenario.proven
              ? text.t("ui.wiki-src-themes-panes.content-proven")
              : text.t("ui.wiki-src-themes-panes.content-not-proven")}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** An `atlas` fence, drawn by the wiki's own embed; its record opens as a pane. */
function Embed({
  yaml,
  record,
  opener,
  ...ctx
}: ContentProps & { yaml: string; record: string | null; opener: string }) {
  const wiki = useWiki();
  return (
    <section className="pn-embed">
      {record ? (
        <button
          type="button"
          className="pn-embed__head"
          data-active={ctx.activeLink === opener ? "" : undefined}
          onClick={() => ctx.open({ kind: "record", id: record }, opener)}
        >
          <span className="pn-embed__id">{record}</span>
          <Icon name="chevronRight" size={16} className="pn-embed__go" />
        </button>
      ) : null}
      <div className="pn-embed__body">
        <WikiEmbed yaml={yaml} k={wiki.k} />
      </div>
    </section>
  );
}

function Block({ block, ...ctx }: ContentProps & { block: ViewBlock }) {
  switch (block.kind) {
    case "heading": {
      const Heading =
        block.level === 2 ? "h2" : block.level === 3 ? "h3" : "h4";
      return (
        <Heading
          id={block.id}
          className={block.level === 2 ? "pn-h2" : "pn-h3"}
        >
          <Inlines inlines={block.inlines} prefix={block.id} {...ctx} />
        </Heading>
      );
    }
    case "paragraph":
      return (
        <p className="pn-p">
          <Inlines inlines={block.inlines} prefix={block.id} {...ctx} />
        </p>
      );
    case "list": {
      const items = block.items.map((item, i) => (
        <li key={i}>
          <Inlines
            inlines={item.inlines}
            prefix={`${block.id}.${i}`}
            {...ctx}
          />
          {item.blocks.map((child) => (
            <Block key={child.id} block={child} {...ctx} />
          ))}
        </li>
      ));
      return block.ordered ? (
        <ol className="pn-list pn-list--ordered">{items}</ol>
      ) : (
        <ul className="pn-list">{items}</ul>
      );
    }
    case "callout":
      return (
        <aside className="pn-callout" data-tone={block.tone}>
          <Icon name={block.tone === "warn" ? "warning" : "info"} size={20} />
          <p>
            <Inlines inlines={block.inlines} prefix={block.id} {...ctx} />
          </p>
        </aside>
      );
    case "quote":
      return (
        <blockquote className="pn-quote">
          <Inlines inlines={block.inlines} prefix={block.id} {...ctx} />
        </blockquote>
      );
    case "code":
      return (
        <CodeBlock
          code={block.code}
          language={block.language}
          text={ctx.text}
        />
      );
    case "table":
      return (
        <div className="pn-table">
          <table>
            <thead>
              <tr>
                {block.head.map((cell, column) => (
                  <th key={column} scope="col">
                    <Inlines
                      inlines={cell}
                      prefix={`${block.id}.h${column}`}
                      {...ctx}
                    />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, r) => (
                <tr key={r}>
                  {row.map((cell, c) => (
                    <td key={c}>
                      <Inlines
                        inlines={cell}
                        prefix={`${block.id}.${r}.${c}`}
                        {...ctx}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case "embed":
      return (
        <Embed
          yaml={block.yaml}
          record={block.record}
          opener={block.id}
          {...ctx}
        />
      );
    case "rule":
      return <hr className="pn-rule" />;
  }
}

/* Lists of pages ----------------------------------------------------------------- */

function PageRows({
  pages,
  prefix,
  ...ctx
}: ContentProps & { pages: Page[]; prefix: string }) {
  return (
    <ul className="pn-rows">
      {pages.map((page) => {
        const opener = `${prefix}.${page.path}`;
        return (
          <li key={page.path}>
            <button
              type="button"
              className="pn-row"
              data-active={ctx.activeLink === opener ? "" : undefined}
              onClick={() => ctx.open({ kind: "page", id: page.path }, opener)}
            >
              <CategoryMark category={page.category} />
              <span className="pn-row__title">{page.title}</span>
              {page.excerpt ? (
                <span className="pn-row__excerpt">{page.excerpt}</span>
              ) : null}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function Related({
  label,
  pages,
  prefix,
  ...ctx
}: ContentProps & { label: string; pages: Page[]; prefix: string }) {
  const capped = useCapped(pages);
  if (pages.length === 0) return null;
  return (
    <section className="pn-related" aria-label={label}>
      <h2 className="pn-eyebrow">
        {label}
        {pages.length > capped.visible.length || !capped.folded ? (
          <span className="pn-eyebrow__count">
            {ctx.text.number(pages.length)}
          </span>
        ) : null}
      </h2>
      <PageRows pages={capped.visible} prefix={prefix} {...ctx} />
      {capped.rest > 0 ? (
        <Button
          variant="quiet"
          size="small"
          className="pn-related__more"
          onClick={capped.more}
        >
          {capped.folded
            ? ctx.text.t("ui.wiki-src-themes-panes.content-all-n", {
                n: pages.length,
              })
            : ctx.text.t("ui.wiki-src-themes-panes.content-n-more", {
                n: capped.rest,
              })}
        </Button>
      ) : null}
    </section>
  );
}

/* Panes ------------------------------------------------------------------------- */

export function PageContent({
  page,
  editor,
  editHead,
  notes,
  ...ctx
}: ContentProps & {
  page: Page;
  /** The in-place editor, drawn where the page's blocks stand. */
  editor?: ReactNode;
  /** The title and lead while the page is edited: editable for a new page. */
  editHead?: { title: ReactNode; lead: ReactNode };
  /** What the host measured about the wiki, above the page. */
  notes?: ReactNode;
}) {
  const wiki = useWiki();
  const records = recordsOfPage(wiki, page);
  const toc = useMemo(() => tocOfPage(page), [page]);
  return (
    <article
      className="pn-page"
      aria-labelledby={`pn-title-${page.path}`}
      data-editing={editor ? "" : undefined}
      data-testid="wiki-article"
      {...{ [ARTICLE_ATTRIBUTE]: "" }}
    >
      <header className="pn-page__head pn-page__head--wide">
        {notes}
        <p className="pn-path">{page.path}</p>
        <h1 className="pn-title" id={`pn-title-${page.path}`}>
          {editHead ? editHead.title : page.title}
        </h1>
        {editHead ? (
          <p className="pn-lede">{editHead.lead}</p>
        ) : page.excerpt ? (
          <p className="pn-lede">{page.excerpt}</p>
        ) : null}
        <p className="pn-byline">
          <StatusBadge page={page} text={ctx.text} />
          {[
            page.author ? <span key="author">{page.author}</span> : null,
            page.updatedAt ? (
              <time key="date" dateTime={page.updatedAt}>
                {ctx.text.t("ui.wiki-src-themes-panes.content-reviewed-when", {
                  when: ctx.text.date(page.updatedAt),
                })}
              </time>
            ) : null,
            page.words ? (
              <span key="words">
                {page.words.toLocaleString(ctx.text.locale)}{" "}
                {ctx.text.t("ui.wiki-src-themes-panes.content-words")}
              </span>
            ) : null,
            page.mirrored ? (
              <span key="mirror" className="pn-byline__mirror">
                <span className="pn-byline__mark">
                  <ConfluenceMark />
                </span>
                {ctx.text.t(
                  "ui.wiki-src-themes-panes.content-mirrored-confluence",
                )}
              </span>
            ) : null,
          ]
            .filter(Boolean)
            .flatMap((part, i) =>
              i
                ? [
                    <span key={`dot${i}`} aria-hidden="true">
                      ·
                    </span>,
                    part,
                  ]
                : [part],
            )}
        </p>
      </header>
      <div className="pn-page__main">
        {records.length > 0 && (
          <ul
            className="pn-chips"
            aria-label={ctx.text.t(
              "ui.wiki-src-themes-panes.content-records-palette",
            )}
          >
            {records.map((record) => {
              const opener = `chip.${record.id}`;
              const { proven, total } = record;
              return (
                <li key={record.id}>
                  <button
                    type="button"
                    className="pn-chip"
                    data-active={ctx.activeLink === opener ? "" : undefined}
                    onClick={() =>
                      ctx.open({ kind: "record", id: record.id }, opener)
                    }
                  >
                    <Dot tone={lifecycleTone(record.lifecycle)} />
                    <span className="pn-chip__id">{record.id}</span>
                    {total ? (
                      <span
                        className="pn-ratio"
                        data-full={proven === total ? "" : undefined}
                      >
                        {proven}/{total}
                      </span>
                    ) : null}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {editor ? (
          <div className="pn-prose pn-prose--editing">{editor}</div>
        ) : (
          <div className="pn-prose">
            {page.blocks.map((block) => (
              <div key={block.id} className="pn-block">
                <Block block={block} {...ctx} />
              </div>
            ))}
          </div>
        )}
        {!editor && (
          <Related
            label={ctx.text.t("ui.wiki-src-themes-panes.content-linked")}
            pages={backlinksIn(wiki, page.path)}
            prefix="back"
            {...ctx}
          />
        )}
      </div>
      {!editor && toc.length > 1 && <Toc entries={toc} text={ctx.text} />}
    </article>
  );
}

/* On this page --------------------------------------------------------------------- */

type TocEntry = ReturnType<typeof tocOfPage>[number];

/** Where a heading counts as being read: this share of the pane's height below its top. */
const READING_LINE = 0.28;
/** Room left above a heading the contents scrolled to, below the fade at the pane top. */
const LANDING_OFFSET = 32;

/**
 * The contents of a page that follow the reading: the pane's own scroll container is the
 * root, so every pane spies on itself. The active entry is the last heading whose top has
 * passed the reading line; at the bottom of the pane it is the last heading, which may
 * never reach the line on a short last section.
 *
 * A click marks its entry at once and scrolls there. The spy then holds still until the
 * reader scrolls themselves (wheel, touch, keys, a drag on the scrollbar), so a section
 * too short to reach the line keeps the mark the reader asked for.
 */
function Toc({ entries, text }: { entries: TocEntry[]; text: PanesText }) {
  const navRef = useRef<HTMLElement>(null);
  const listRef = useRef<HTMLOListElement>(null);
  const [active, setActive] = useState(entries[0]?.id);
  const [marker, setMarker] = useState<{ top: number; height: number }>();
  const held = useRef(false);

  useEffect(() => {
    const nav = navRef.current;
    const scroller = nav?.closest<HTMLElement>("[data-scroll]");
    const article = nav?.closest("article");
    if (!nav || !scroller || !article) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      if (held.current) return;
      const atEnd =
        scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2;
      if (atEnd && scroller.scrollTop > 0) {
        setActive(entries[entries.length - 1].id);
        return;
      }
      const box = scroller.getBoundingClientRect();
      const line = box.top + box.height * READING_LINE;
      let current = entries[0].id;
      for (const entry of entries) {
        const heading = article.querySelector(`#${CSS.escape(entry.id)}`);
        if (heading && heading.getBoundingClientRect().top <= line)
          current = entry.id;
      }
      setActive(current);
    };
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(measure);
    };
    const release = () => {
      held.current = false;
    };
    const resize = new ResizeObserver(schedule);
    resize.observe(scroller);
    scroller.addEventListener("scroll", schedule, { passive: true });
    for (const type of ["wheel", "touchstart", "pointerdown", "keydown"])
      scroller.addEventListener(type, release, { passive: true });
    measure();
    return () => {
      window.cancelAnimationFrame(frame);
      resize.disconnect();
      scroller.removeEventListener("scroll", schedule);
      for (const type of ["wheel", "touchstart", "pointerdown", "keydown"])
        scroller.removeEventListener(type, release);
    };
  }, [entries]);

  // The marker follows the active entry; it is placed before the first paint.
  useLayoutEffect(() => {
    const link = listRef.current?.querySelector<HTMLElement>(
      `[data-entry="${CSS.escape(active ?? "")}"]`,
    );
    if (link) setMarker({ top: link.offsetTop, height: link.offsetHeight });
  }, [active]);

  const go = (id: string, nav: HTMLElement) => {
    const scroller = nav.closest<HTMLElement>("[data-scroll]");
    const heading = nav.closest("article")?.querySelector(`#${CSS.escape(id)}`);
    if (!scroller || !heading) return;
    held.current = true;
    setActive(id);
    const reduced =
      !!nav.closest('[data-motion="reduced"]') ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    scroller.scrollTo({
      top:
        scroller.scrollTop +
        heading.getBoundingClientRect().top -
        scroller.getBoundingClientRect().top -
        LANDING_OFFSET,
      behavior: reduced ? "auto" : "smooth",
    });
  };

  return (
    <nav
      className="pn-toc"
      ref={navRef}
      aria-label={text.t("ui.wiki-src-themes-panes.content-page")}
    >
      <h2 className="pn-eyebrow">
        {text.t("ui.wiki-src-themes-panes.content-page")}
      </h2>
      <ol ref={listRef}>
        {entries.map((entry) => (
          <li key={entry.id} data-level={entry.level}>
            <a
              href={`#${entry.id}`}
              data-entry={entry.id}
              aria-current={active === entry.id ? "location" : undefined}
              onClick={(event) => {
                event.preventDefault();
                if (navRef.current) go(entry.id, navRef.current);
              }}
            >
              {entry.label}
            </a>
          </li>
        ))}
      </ol>
      {marker && (
        <span
          className="pn-toc__marker"
          aria-hidden="true"
          style={
            {
              "--pn-marker-top": `${marker.top}px`,
              "--pn-marker-height": `${marker.height}px`,
            } as CSSProperties
          }
        />
      )}
    </nav>
  );
}

const NO_COMMITS: Commit[] = [];

/** A page's commits from git, newest first, thirty at a time. */
export function HistoryContent({
  page,
  text,
  onBack,
}: {
  page: Page;
  text: PanesText;
  onBack: () => void;
}) {
  const log = usePageLog(page.path, true);
  const commits = log.kind === "log" ? log.commits : NO_COMMITS;
  const paged = usePaged(commits, 30);
  return (
    <section
      className="pn-history"
      aria-label={text.t("ui.wiki-src-themes-panes.content-history")}
      data-testid="wiki-history"
    >
      <Button
        variant="quiet"
        size="small"
        icon="back"
        className="pn-history__back"
        onClick={onBack}
      >
        {text.t("ui.wiki-src-themes-panes.content-back-page")}
      </Button>
      <p className="pn-path">{page.path}</p>
      <h2 className="pn-title">
        {text.t("ui.wiki-src-themes-panes.content-history")}
      </h2>
      {log.kind === "log" && commits.length ? (
        <p className="pn-lede">
          {text.t("ui.wiki-src-themes-panes.content-n-commits", {
            n: commits.length,
          })}
        </p>
      ) : null}
      {log.kind === "failed" ? (
        <p className="pn-lede" data-tone="bad">
          {text.t("ui.wiki-src-themes-panes.content-history-could-not-read")}{" "}
          {log.message}
        </p>
      ) : log.kind === "unversioned" ? (
        <p className="pn-lede">
          {text.t(
            "ui.wiki-src-themes-panes.content-not-versioned-no-git-repository-holds",
          )}
        </p>
      ) : log.kind === "log" && !commits.length ? (
        <p className="pn-lede">
          {text.t("ui.wiki-src-themes-panes.content-no-commit-names-page-yet")}
        </p>
      ) : null}
      <ol className="pn-versions">
        {paged.visible.map((commit, offset) => (
          <li
            key={commit.hash}
            className="pn-version"
            data-latest={paged.start + offset === 0 ? "" : undefined}
            data-testid="wiki-history-commit"
          >
            <span className="pn-version__id">{commit.hash.slice(0, 7)}</span>
            <span className="pn-version__message">{commit.subject}</span>
            <span className="pn-version__meta">
              {commit.author} ·{" "}
              <time dateTime={commit.date}>{text.date(commit.date)}</time>
            </span>
          </li>
        ))}
      </ol>
      {log.kind === "log" && log.shallow ? (
        <p className="pn-lede">
          {text.t(
            "ui.wiki-src-themes-panes.content-shallow-clone-older-commits-may-missing",
          )}
        </p>
      ) : null}
      {paged.pages > 1 ? (
        <div className="pn-history__pager">
          <IconButton
            variant="quiet"
            size="small"
            icon="back"
            label={text.t("ui.wiki-src-themes-panes.content-newer-versions")}
            disabled={paged.page === 0}
            onClick={paged.previous}
          />
          <span className="pn-history__range">
            {text.t("ui.wiki-src-themes-panes.content-n", {
              from: paged.start + 1,
              to: paged.end,
              n: commits.length,
            })}
          </span>
          <IconButton
            variant="quiet"
            size="small"
            icon="forward"
            label={text.t("ui.wiki-src-themes-panes.content-older-versions")}
            disabled={paged.page >= paged.pages - 1}
            onClick={paged.next}
          />
        </div>
      ) : null}
    </section>
  );
}

export function RecordContent({
  id,
  onOpenRecord,
  ...ctx
}: ContentProps & { id: string; onOpenRecord: (id: string) => void }) {
  const wiki = useWiki();
  const lifecycle = useLifecycleLabel();
  const record = wikiRecord(wiki, id);
  if (!record) return null;
  const { proven, total } = provenOf(wiki, id);
  return (
    <article
      className="pn-page pn-page--record"
      aria-labelledby={`pn-title-${id}`}
    >
      <div className="pn-page__main">
        <header className="pn-page__head">
          <p className="pn-path">{record.id}</p>
          <h1 className="pn-title" id={`pn-title-${id}`}>
            {record.summary || record.label}
          </h1>
        </header>
        <div className="pn-facts">
          <Badge tone={lifecycleTone(record.lifecycle)}>
            {lifecycle(record.lifecycle)}
          </Badge>
          {total ? (
            <>
              <span className="pn-facts__ratio">
                <span className="pn-facts__figure">
                  {proven}
                  <span className="pn-facts__of">/{total}</span>
                </span>
                <span className="pn-facts__label">
                  {ctx.text.t("ui.wiki-src-themes-panes.content-scenarios")}{" "}
                  {ctx.text.t("ui.wiki-src-themes-panes.content-proven")}
                </span>
              </span>
              <Meter
                value={proven / total}
                tone={proven === total ? "ok" : "warn"}
                label={`${proven}/${total} ${ctx.text.t("ui.wiki-src-themes-panes.content-proven")}`}
              />
            </>
          ) : null}
          <Button
            variant="quiet"
            size="small"
            icon="forward"
            onClick={() => onOpenRecord(record.id)}
          >
            {ctx.text.t("ui.wiki-src-themes-panes.content-open-record")}
          </Button>
        </div>
        {record.scenarios.length ? (
          <section
            className="pn-block"
            aria-label={ctx.text.t(
              "ui.wiki-src-themes-panes.content-scenarios",
            )}
          >
            <h2 className="pn-eyebrow">
              {ctx.text.t("ui.wiki-src-themes-panes.content-scenarios")}
            </h2>
            <ScenarioList record={record} text={ctx.text} />
          </section>
        ) : null}
        <div className="pn-block">
          <Related
            label={ctx.text.t("ui.wiki-src-themes-panes.content-mentioned")}
            pages={mentionsOf(wiki, id)}
            prefix="mention"
            {...ctx}
          />
        </div>
      </div>
    </article>
  );
}

export function TermContent({ id, ...ctx }: ContentProps & { id: string }) {
  const wiki = useWiki();
  const term = wikiTerm(wiki, id);
  return (
    <article
      className="pn-page pn-page--term"
      aria-labelledby={`pn-title-term-${id}`}
    >
      <div className="pn-page__main">
        <header className="pn-page__head">
          <h1 className="pn-title" id={`pn-title-term-${id}`}>
            {id}
          </h1>
          <p className="pn-lede">{term?.definition}</p>
        </header>
        <div className="pn-block">
          <Related
            label={ctx.text.t("ui.wiki-src-themes-panes.content-used")}
            pages={usesOf(wiki, id)}
            prefix="use"
            {...ctx}
          />
        </div>
      </div>
    </article>
  );
}

export function MissingContent({
  path,
  label,
  onCreate,
  ...ctx
}: ContentProps & {
  path: string;
  label: string;
  onCreate: (trigger: HTMLElement) => void;
}) {
  const wiki = useWiki();
  return (
    <article
      className="pn-page pn-page--missing"
      aria-labelledby={`pn-title-${path}`}
      data-testid="wiki-missing"
    >
      <div className="pn-page__main">
        <header className="pn-page__head">
          <p className="pn-path">{path}</p>
          <h1 className="pn-title pn-title--missing" id={`pn-title-${path}`}>
            {label}
          </h1>
          <p className="pn-lede">
            {ctx.text.t(
              "ui.wiki-src-themes-panes.content-page-does-not-exist-yet",
            )}
          </p>
        </header>
        <div className="pn-block pn-missing__create">
          <Button
            data-wiki-edit=""
            variant="primary"
            icon="plus"
            onClick={(event) => onCreate(event.currentTarget)}
          >
            {ctx.text.t("ui.wiki-src-themes-panes.content-create-page")}
          </Button>
        </div>
        <div className="pn-block">
          <Related
            label={ctx.text.t("ui.wiki-src-themes-panes.content-linked")}
            pages={brokenFrom(wiki, path)}
            prefix="broken"
            {...ctx}
          />
        </div>
      </div>
    </article>
  );
}

/* The index ---------------------------------------------------------------------- */

/** Pages a category shows on the home before its "All n" link. */
const HOME_TOP = 6;
/** Where the rail remembers which categories the reader opened or closed. */
const RAIL_KEY = "facet.atlas.plugin.wiki.panes.rail";
/** Typed letters within this pause form one type-ahead query. */
const TYPE_AHEAD_MS = 600;

const FILTERS: { key: PageFilter; label: string }[] = [
  { key: "draft", label: "ui.wiki-src-themes-panes.content-drafts" },
  { key: "outdated", label: "ui.wiki-src-themes-panes.content-outdated" },
  { key: "broken", label: "ui.wiki-src-themes-panes.content-broken-links" },
];

const byTitle = (a: Page, b: Page) => a.title.localeCompare(b.title);

/** The narrowest column of categories on the home, and the gap between columns (px). */
const COLUMN_MIN = 288;
const COLUMN_GAP = 48;
const COLUMNS_MAX = 4;

/**
 * Categories spread over `count` columns like masonry: each goes to the column that is
 * shortest so far, in the wiki's category order, so a short category fills the space a
 * long one leaves instead of leaving a hole. The weight is the rows a category shows.
 */
function balance<G extends { pages: Page[] }>(groups: G[], count: number) {
  const columns = Array.from({ length: count }, () => ({
    height: 0,
    groups: [] as G[],
  }));
  for (const group of groups) {
    const shortest = columns.reduce((low, column) =>
      column.height < low.height ? column : low,
    );
    shortest.groups.push(group);
    shortest.height +=
      1.5 +
      Math.min(group.pages.length, HOME_TOP) +
      (group.pages.length > HOME_TOP ? 0.8 : 0);
  }
  return columns.map((column) => column.groups);
}

export function IndexContent({
  openPaths,
  wide,
  narrow,
  currentCategory,
  ...ctx
}: ContentProps & {
  /** The index alone: the wiki's home, with the recent changes above the categories. */
  wide: boolean;
  /** Phone width: the home's categories become an accordion. */
  narrow: boolean;
  /** The category of the page being read; the rail keeps it open. */
  currentCategory?: string;
  /** Paths open in the trail; their rows are marked. */
  openPaths: Set<string>;
}) {
  // Search lives in the trail bar alone (⌘K, "/"); the index only lists.
  return wide ? (
    <Home narrow={narrow} openPaths={openPaths} {...ctx} />
  ) : (
    <Rail currentCategory={currentCategory} openPaths={openPaths} {...ctx} />
  );
}

/** The status chips: only those with pages behind them; none at all is no line. */
function StatusChips({
  counts,
  filter,
  onFilter,
  text,
}: {
  counts: Record<PageFilter, number>;
  filter: PageFilter | null;
  onFilter: (filter: PageFilter | null) => void;
  text: PanesText;
}) {
  const shown = FILTERS.filter(({ key }) => counts[key] > 0);
  if (shown.length === 0) return null;
  return (
    <div
      className="pn-filters"
      role="group"
      aria-label={text.t("ui.wiki-src-themes-panes.content-page-status")}
    >
      {shown.map(({ key, label }) => (
        <Chip
          key={key}
          pressed={filter === key}
          count={counts[key]}
          onPressedChange={(pressed) => onFilter(pressed ? key : null)}
        >
          {text.t(label)}
        </Chip>
      ))}
    </div>
  );
}

/** One line of a page list: title, and the status when it is not current. */
function Entry({
  page,
  opener,
  openPaths,
  ...ctx
}: ContentProps & {
  page: Page;
  opener: string;
  openPaths: Set<string>;
}) {
  return (
    <button
      type="button"
      className="pn-entry"
      data-path={page.path}
      aria-current={openPaths.has(page.path) ? "page" : undefined}
      data-active={ctx.activeLink === opener ? "" : undefined}
      onClick={() => ctx.open({ kind: "page", id: page.path }, opener)}
    >
      <span className="pn-entry__line">
        <span className="pn-entry__title">{page.title}</span>
        {marked(page.status) && (
          <span className="pn-entry__status">
            <Dot tone={STATUS_TONE[page.status]} />
            <span className="pn-entry__status-label">
              {ctx.text.status(page)}
            </span>
          </span>
        )}
      </span>
    </button>
  );
}

function Home({
  narrow,
  openPaths,
  ...ctx
}: ContentProps & { narrow: boolean; openPaths: Set<string> }) {
  const wiki = useWiki();
  const [filter, setFilter] = useState<PageFilter | null>(null);
  const [unfolded, setUnfolded] = useState<Set<string>>(() => new Set());
  const groupsRef = useRef<HTMLDivElement>(null);
  const [columnCount, setColumnCount] = useState(COLUMNS_MAX);
  useLayoutEffect(() => {
    const node = groupsRef.current;
    if (!node) return;
    const observer = new ResizeObserver(([entry]) =>
      setColumnCount(
        Math.max(
          1,
          Math.min(
            COLUMNS_MAX,
            Math.floor(
              (entry.contentRect.width + COLUMN_GAP) /
                (COLUMN_MIN + COLUMN_GAP),
            ),
          ),
        ),
      ),
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const counts = useMemo(() => filterCounts(wiki.pages), [wiki]);
  // Only pages someone confirmed have a date; without one nothing is "recent".
  const recent = useMemo(
    () =>
      [...wiki.pages]
        .filter((page) => page.updatedAt)
        .sort(newestFirst)
        .slice(0, 4),
    [wiki],
  );
  const groups = useMemo(
    () =>
      wiki.categories
        .map((category) => ({
          category,
          pages: wiki.pages
            .filter(
              (page) =>
                page.category === category.key && matchesFilter(page, filter),
            )
            .sort(newestFirst),
        }))
        .filter((group) => group.pages.length > 0),
    [wiki, filter],
  );
  const columns = useMemo(
    () => balance(groups, narrow ? 1 : columnCount),
    [groups, narrow, columnCount],
  );
  const toggle = (key: string) =>
    setUnfolded((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  return (
    <div className="pn-index" data-wide="">
      <header className="pn-index__hero">
        <h1 className="pn-index__title">
          {ctx.text.t("ui.wiki-src-themes-panes.content-wiki")}
        </h1>
        <p className="pn-index__count">
          {ctx.text.number(wiki.pages.length)}{" "}
          {ctx.text.t("ui.wiki-src-themes-panes.content-pages-renderpane")} ·{" "}
          {ctx.text.number(wiki.records.length)}{" "}
          {ctx.text.t("ui.wiki-src-themes-panes.content-records")}
        </p>
      </header>
      {recent.length ? (
        <section className="pn-recent" aria-labelledby="pn-recent">
          <h2 className="pn-eyebrow" id="pn-recent">
            {ctx.text.t("ui.wiki-src-themes-panes.content-recently-changed")}
          </h2>
          <ul className="pn-recent__cards">
            {recent.map((page) => (
              <li key={page.path}>
                <button
                  type="button"
                  className="pn-card"
                  onClick={() =>
                    ctx.open(
                      { kind: "page", id: page.path },
                      `recent.${page.path}`,
                    )
                  }
                >
                  <span className="pn-card__cat">
                    <CategoryMark category={page.category} />
                    {ctx.text.category(page.category)}
                  </span>
                  <span className="pn-card__title">{page.title}</span>
                  {page.excerpt ? (
                    <span className="pn-card__excerpt">{page.excerpt}</span>
                  ) : null}
                  <span className="pn-card__meta">
                    {[
                      page.author,
                      page.updatedAt ? ctx.text.date(page.updatedAt) : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <section
        className="pn-home"
        aria-label={ctx.text.t("ui.wiki-src-themes-panes.content-pages")}
      >
        <StatusChips
          counts={counts}
          filter={filter}
          onFilter={setFilter}
          text={ctx.text}
        />
        <div
          className="pn-index__groups"
          ref={groupsRef}
          style={{ "--pn-columns": columns.length } as CSSProperties}
        >
          {columns.map((column, c) => (
            <div className="pn-index__column" key={c}>
              {column.map(({ category, pages }) => {
                const open = !narrow || unfolded.has(category.key);
                const listId = `pn-home-${category.key}`;
                const label = (
                  <>
                    <CategoryMark category={category.key} />
                    <span className="pn-group__name">
                      {ctx.text.category(category.key)}
                    </span>
                    <span className="pn-group__count">{pages.length}</span>
                  </>
                );
                return (
                  <section
                    key={category.key}
                    className="pn-group"
                    aria-labelledby={`pn-cat-${category.key}`}
                  >
                    <h2
                      className="pn-group__label"
                      id={`pn-cat-${category.key}`}
                    >
                      {narrow ? (
                        <button
                          type="button"
                          className="pn-group__toggle"
                          aria-expanded={open}
                          aria-controls={listId}
                          onClick={() => toggle(category.key)}
                        >
                          {label}
                          <Icon
                            name="chevronDown"
                            size={16}
                            className="pn-group__chevron"
                          />
                        </button>
                      ) : (
                        label
                      )}
                    </h2>
                    {open && (
                      <>
                        <ul className="pn-group__pages" id={listId}>
                          {pages.slice(0, HOME_TOP).map((page) => (
                            <li key={page.path}>
                              <Entry
                                page={page}
                                opener={`index.${page.path}`}
                                openPaths={openPaths}
                                {...ctx}
                              />
                            </li>
                          ))}
                        </ul>
                        {pages.length > HOME_TOP && (
                          <button
                            type="button"
                            className="pn-group__all"
                            data-active={
                              ctx.activeLink === `all.${category.key}`
                                ? ""
                                : undefined
                            }
                            onClick={() =>
                              ctx.open(
                                {
                                  kind: "category",
                                  id: category.key,
                                  filter: filter ?? undefined,
                                },
                                `all.${category.key}`,
                              )
                            }
                          >
                            {ctx.text.t("ui.wiki-src-themes-panes.content-all")}{" "}
                            {pages.length}
                            <Icon name="chevronRight" size={16} />
                          </button>
                        )}
                      </>
                    )}
                  </section>
                );
              })}
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

function readRail(): Record<string, boolean> {
  try {
    return JSON.parse(window.sessionStorage.getItem(RAIL_KEY) ?? "{}");
  } catch {
    return {};
  }
}

/** A category up to this size lists every page in the rail. */
const RAIL_WHOLE = 12;
/** Pages on either side of the anchor in a larger one. */
const RAIL_AROUND = 4;

function railWindow(pages: Page[], anchor: string | undefined) {
  if (pages.length <= RAIL_WHOLE) return pages;
  const at = Math.max(
    0,
    pages.findIndex((page) => page.path === anchor),
  );
  const span = RAIL_AROUND * 2 + 1;
  const start = Math.max(0, Math.min(at - RAIL_AROUND, pages.length - span));
  return pages.slice(start, start + span);
}

/**
 * The index beside open panes: every category folds, the one being read is open by
 * default. A category the reader opened or closed stays that way for the session. Letters
 * typed while the rail has the focus jump to the first title that starts with them. A
 * large category lists a window of its pages around the one open (or the one typed to)
 * and "All n", which opens the category as a pane.
 */
function Rail({
  currentCategory,
  openPaths,
  ...ctx
}: ContentProps & { currentCategory?: string; openPaths: Set<string> }) {
  const wiki = useWiki();
  const [chosen, setChosen] = useState<Record<string, boolean>>(readRail);
  const typed = useRef({ query: "", at: 0 });
  const rootRef = useRef<HTMLDivElement>(null);
  // The page a large category's window centres on, when type-ahead moved there.
  const [anchor, setAnchor] = useState<Record<string, string>>({});
  const groups = useMemo(
    () =>
      wiki.categories
        .map((category) => ({
          category,
          pages: wiki.pages
            .filter((page) => page.category === category.key)
            .sort(byTitle),
        }))
        .filter((group) => group.pages.length > 0),
    [wiki],
  );
  const isOpen = (key: string) => chosen[key] ?? key === currentCategory;
  const choose = (key: string, open: boolean) =>
    setChosen((current) => {
      const next = { ...current, [key]: open };
      window.sessionStorage.setItem(RAIL_KEY, JSON.stringify(next));
      return next;
    });

  const typeAhead = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const { key } = event;
    if (
      key.length !== 1 ||
      key === "/" ||
      key === " " ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey
    )
      return;
    const now = event.timeStamp;
    const query =
      now - typed.current.at < TYPE_AHEAD_MS
        ? typed.current.query + key.toLowerCase()
        : key.toLowerCase();
    typed.current = { query, at: now };
    const order = groups.flatMap((group) => group.pages);
    const from = order.findIndex(
      (page) =>
        page.path ===
        (document.activeElement as HTMLElement | null)?.dataset?.path,
    );
    // One letter steps on to the next match; a longer query may stay where it is.
    const start = query.length === 1 ? from + 1 : Math.max(from, 0);
    const match = [...order.slice(start), ...order.slice(0, start)].find(
      (page) => page.title.toLowerCase().startsWith(query),
    );
    if (!match) return;
    event.preventDefault();
    if (!isOpen(match.category)) choose(match.category, true);
    setAnchor((current) => ({ ...current, [match.category]: match.path }));
    window.requestAnimationFrame(() =>
      rootRef.current
        ?.querySelector<HTMLElement>(`[data-path="${CSS.escape(match.path)}"]`)
        ?.focus(),
    );
  };

  return (
    // Letters typed anywhere in the rail jump to a title; every target is a real button.
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions
    <div className="pn-index pn-rail" ref={rootRef} onKeyDown={typeAhead}>
      {groups.map(({ category, pages }) => {
        const open = isOpen(category.key);
        const listId = `pn-rail-${category.key}`;
        return (
          <section
            key={category.key}
            className="pn-group"
            aria-labelledby={`pn-rail-cat-${category.key}`}
          >
            <h2 className="pn-group__label" id={`pn-rail-cat-${category.key}`}>
              <button
                type="button"
                className="pn-group__toggle"
                aria-expanded={open}
                aria-controls={listId}
                onClick={() => choose(category.key, !open)}
              >
                <CategoryMark category={category.key} />
                <span className="pn-group__name">
                  {ctx.text.category(category.key)}
                </span>
                <span className="pn-group__count">{pages.length}</span>
                <Icon
                  name="chevronDown"
                  size={16}
                  className="pn-group__chevron"
                />
              </button>
            </h2>
            {open && (
              <ul className="pn-group__pages" id={listId}>
                {railWindow(
                  pages,
                  anchor[category.key] ??
                    pages.find((page) => openPaths.has(page.path))?.path,
                ).map((page) => (
                  <li key={page.path}>
                    <Entry
                      page={page}
                      opener={`index.${page.path}`}
                      openPaths={openPaths}
                      {...ctx}
                    />
                  </li>
                ))}
                {pages.length > RAIL_WHOLE ? (
                  <li>
                    <button
                      type="button"
                      className="pn-entry pn-rail__all"
                      onClick={() =>
                        ctx.open(
                          { kind: "category", id: category.key },
                          `index.all.${category.key}`,
                        )
                      }
                    >
                      {ctx.text.t("ui.wiki-src-themes-panes.content-all-n", {
                        n: pages.length,
                      })}
                    </button>
                  </li>
                ) : null}
              </ul>
            )}
          </section>
        );
      })}
    </div>
  );
}

/* A category as a list ------------------------------------------------------------- */

export function CategoryContent({
  id,
  initialFilter,
  openPaths,
  ...ctx
}: ContentProps & {
  id: string;
  initialFilter?: PageFilter;
  openPaths: Set<string>;
}) {
  const wiki = useWiki();
  const list = useCategoryList(wiki, id, initialFilter ?? null);
  const { sort } = list;
  const header = (by: SortKey, label: string) => (
    <th
      scope="col"
      aria-sort={
        sort.by === by
          ? sort.dir === "asc"
            ? "ascending"
            : "descending"
          : undefined
      }
    >
      <button
        type="button"
        className="pn-pages__sort"
        onClick={() => list.sortBy(by)}
      >
        {label}
        {sort.by === by && (
          <Icon
            name={sort.dir === "asc" ? "up" : "down"}
            size={14}
            aria-hidden="true"
          />
        )}
      </button>
    </th>
  );

  return (
    <article
      className="pn-page pn-category"
      aria-labelledby={`pn-title-cat-${id}`}
    >
      <header className="pn-page__head pn-page__head--wide">
        {id !== "*" && id ? <p className="pn-path">{id}/</p> : null}
        <h1 className="pn-title" id={`pn-title-cat-${id}`}>
          {id === "*"
            ? ctx.text.t("ui.wiki-src-themes-panes.content-all-pages")
            : ctx.text.category(id)}
        </h1>
        <p className="pn-lede">
          {ctx.text.number(list.all.length)}{" "}
          {ctx.text.t("ui.wiki-src-themes-panes.content-pages-renderpane")}
        </p>
      </header>
      <div className="pn-page__main pn-category__main">
        <div className="pn-category__tools">
          {list.all.length >= ROWS_FIRST ? (
            <SearchField
              className="pn-category__find"
              label={ctx.text.t(
                "ui.wiki-src-themes-panes.content-filter-pages",
              )}
              placeholder={ctx.text.t(
                "ui.wiki-src-themes-panes.content-filter-pages",
              )}
              value={list.query}
              onValueChange={list.setQuery}
            />
          ) : null}
          <StatusChips
            counts={list.counts}
            filter={list.filter}
            onFilter={list.setFilter}
            text={ctx.text}
          />
        </div>
        <table className="pn-pages">
          <thead>
            <tr>
              {header(
                "title",
                ctx.text.t("ui.wiki-src-themes-panes.content-title"),
              )}
              <th scope="col" className="pn-pages__status">
                {ctx.text.t("ui.wiki-src-themes-panes.content-status")}
              </th>
              {header(
                "updated",
                ctx.text.t("ui.wiki-src-themes-panes.content-updated"),
              )}
            </tr>
          </thead>
          {list.folders.map(({ folder, pages, total, folded }) => (
            <tbody key={folder || "-"}>
              {folder && (
                <tr className="pn-pages__folder">
                  <th scope="rowgroup" colSpan={3}>
                    <button
                      type="button"
                      className="pn-pages__fold"
                      aria-expanded={!folded}
                      onClick={() => list.toggleFolder(folder)}
                    >
                      <Icon name={folded ? "forward" : "down"} size={14} />
                      <span>{folderLabel(folder)}</span>
                      <span className="pn-pages__count">
                        {ctx.text.number(total)}
                      </span>
                    </button>
                  </th>
                </tr>
              )}
              {pages.map((page) => {
                const opener = `category.${page.path}`;
                return (
                  <tr key={page.path}>
                    <td>
                      <button
                        type="button"
                        className="pn-pages__open"
                        aria-current={
                          openPaths.has(page.path) ? "page" : undefined
                        }
                        data-active={ctx.activeLink === opener ? "" : undefined}
                        onClick={() =>
                          ctx.open({ kind: "page", id: page.path }, opener)
                        }
                      >
                        {page.title}
                      </button>
                    </td>
                    <td className="pn-pages__status">
                      {marked(page.status) && (
                        <span className="pn-entry__status">
                          <Dot tone={STATUS_TONE[page.status]} />
                          {ctx.text.status(page)}
                        </span>
                      )}
                    </td>
                    <td className="pn-pages__date">
                      {page.updatedAt ? (
                        <time dateTime={page.updatedAt}>
                          {ctx.text.date(page.updatedAt)}
                        </time>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          ))}
        </table>
        {list.kept === 0 ? (
          <p className="pn-category__empty">
            {ctx.text.t("ui.wiki-src-themes-panes.content-no-pages-found")}
          </p>
        ) : null}
        {list.rest > 0 ? (
          <Button
            variant="quiet"
            size="small"
            className="pn-related__more"
            onClick={list.showMore}
          >
            {ctx.text.t("ui.wiki-src-themes-panes.content-n-more", {
              n: list.rest,
            })}
          </Button>
        ) : null}
      </div>
    </article>
  );
}

export function paneTitle(
  target: PaneTarget,
  wiki: Wiki,
  text: PanesText,
): string {
  if (target.kind === "page")
    return wikiPage(wiki, target.id)?.title ?? target.id;
  if (target.kind === "category")
    return target.id === "*"
      ? text.t("ui.wiki-src-themes-panes.content-all-pages")
      : text.category(target.id);
  if (target.kind === "record") return target.id;
  if (target.kind === "term") return target.id;
  return target.label;
}

export const KIND_LABEL: Record<Exclude<PaneTarget["kind"], "page">, string> = {
  record: "ui.wiki-src-themes-panes.content-record",
  term: "ui.wiki-src-themes-panes.content-glossary",
  missing: "ui.wiki-src-themes-panes.content-missing-page",
  category: "ui.wiki-src-themes-panes.content-category",
};
