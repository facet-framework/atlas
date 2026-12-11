/**
 * The Book's page: the article set like a book page, the margin whose notes stand
 * beside the sentence that mentions them, and the hairline that ties a mention to
 * its note. Also the wiki's contents, a category's list, and a page nobody wrote.
 *
 * @facet: customization/documents/wiki-plugin
 * @facet-role: related
 */

import {
  forwardRef,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  Breadcrumbs,
  Button,
  Chip,
  Dot,
  Icon,
  IconButton,
  SearchField,
  type IconName,
} from "@facet-tools/ui";

import { ConfluenceMark } from "../../confluence/badge";
import WikiEmbed from "../../wiki/Embed";
import { useCapped } from "../capped";
import {
  ROWS_FIRST,
  filterCounts,
  folderLabel,
  useCategoryList,
  type PageFilter,
  type SortKey,
} from "../category";
import { ARTICLE_ATTRIBUTE } from "../contract";
import { STATUS_TONE, marked } from "../model";
import {
  backlinksIn,
  pagesOf,
  rankPages,
  useWiki,
  wikiRecord,
  type Page,
  type ViewBlock,
} from "../view";
import { useBook } from "./context";
import {
  categoryRoute,
  minutesOf,
  newestOf,
  nextReadOf,
  notesOf,
  provenOf,
  recentlyChanged,
  relativeTime,
  shortDate,
  type BookNote,
} from "./model";
import { inkIn } from "./motion";
import { Inlines, NoteCard } from "./Notes";

/** Space between two stacked notes, in px; matches --t-space-xl. */
const NOTE_GAP = 24;
/** A note's first line sits this far above its anchor's top, so the baselines meet. */
const NOTE_LIFT = 4;
/** How far a crowded note may rise above its anchor, in px. */
const NOTE_RISE = 32;

/** `el`'s distance from the top of `ancestor`, ignoring transforms. */
function offsetWithin(el: HTMLElement, ancestor: HTMLElement): number {
  let top = 0;
  let node: HTMLElement | null = el;
  while (node && node !== ancestor) {
    top += node.offsetTop;
    node = node.offsetParent as HTMLElement | null;
  }
  return top;
}

function CodeBlock({ language, code }: { language: string; code: string }) {
  const { t } = useBook();
  const [copied, setCopied] = useState(false);
  return (
    <figure className="book-code">
      <figcaption className="book-code__head">
        <span>{language}</span>
        <span className="book-code__done" aria-live="polite">
          {copied ? t("ui.wiki-src-themes-book.leaf-copied") : ""}
        </span>
        <IconButton
          size="small"
          variant="quiet"
          icon={copied ? "check" : "copy"}
          label={t("ui.wiki-src-themes-book.leaf-copy")}
          onClick={() => {
            void navigator.clipboard?.writeText(code).catch(() => undefined);
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1600);
          }}
        />
      </figcaption>
      <pre>
        <code>{code}</code>
      </pre>
    </figure>
  );
}

/** An `atlas` fence, drawn by the wiki's own embed. */
function Embed({ yaml }: { yaml: string }) {
  const wiki = useWiki();
  return (
    <div className="book-embed">
      <WikiEmbed yaml={yaml} k={wiki.k} />
    </div>
  );
}

function BlockBody({ block }: { block: ViewBlock }) {
  switch (block.kind) {
    case "heading": {
      const Heading =
        block.level === 2 ? "h2" : block.level === 3 ? "h3" : "h4";
      return (
        <Heading
          id={`book-${block.id}`}
          className={block.level === 2 ? "book-h2" : "book-h3"}
        >
          <Inlines inlines={block.inlines} />
        </Heading>
      );
    }
    case "paragraph":
      return (
        <p className="book-p">
          <Inlines inlines={block.inlines} />
        </p>
      );
    case "list": {
      const List = block.ordered ? "ol" : "ul";
      return (
        <List className="book-list">
          {block.items.map((item, index) => (
            <li key={index}>
              <Inlines inlines={item.inlines} />
              {item.blocks.map((child) => (
                <BlockBody key={child.id} block={child} />
              ))}
            </li>
          ))}
        </List>
      );
    }
    case "callout":
      return (
        <aside className="book-callout" data-tone={block.tone}>
          <Icon name={block.tone === "warn" ? "warning" : "info"} size={20} />
          <p>
            <Inlines inlines={block.inlines} />
          </p>
        </aside>
      );
    case "quote":
      return (
        <blockquote className="book-quote">
          <Inlines inlines={block.inlines} />
        </blockquote>
      );
    case "code":
      return <CodeBlock language={block.language} code={block.code} />;
    case "table":
      return (
        <div className="book-table">
          <table>
            <thead>
              <tr>
                {block.head.map((cell, column) => (
                  <th key={column} scope="col">
                    <Inlines inlines={cell} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, index) => (
                <tr key={index}>
                  {row.map((cell, column) => (
                    <td key={column}>
                      <Inlines inlines={cell} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case "embed":
      return <Embed yaml={block.yaml} />;
    case "rule":
      return <hr className="book-rule" />;
  }
}

function chipOf(note: BookNote): { label: string; icon: IconName } {
  switch (note.kind) {
    case "record": {
      const { proven, total } = provenOf(note.record);
      return {
        label: total
          ? `${note.record.label} · ${proven}/${total}`
          : note.record.label,
        icon: "document",
      };
    }
    case "term":
      return { label: note.term.term, icon: "book" };
    case "page":
      return { label: note.page.title, icon: "file" };
    case "broken":
      return { label: note.label, icon: "error" };
  }
}

/** On a phone the margin folds into footnotes after their paragraph. */
function Footnotes({ notes }: { notes: BookNote[] }) {
  const book = useBook();
  return (
    <div className="book-foot">
      <div className="book-foot__chips">
        {notes.map((note) => {
          const chip = chipOf(note);
          return (
            <Chip
              key={note.id}
              icon={chip.icon}
              pressed={book.expanded.has(`foot:${note.id}`)}
              onPressedChange={() => book.toggle(`foot:${note.id}`)}
            >
              {chip.label}
            </Chip>
          );
        })}
      </div>
      {notes
        .filter((note) => book.expanded.has(`foot:${note.id}`))
        .map((note) => (
          <div
            key={note.id}
            className="book-note book-note--foot"
            data-kind={note.kind}
          >
            <NoteCard note={note} />
          </div>
        ))}
    </div>
  );
}

/** The margin: notes placed beside their anchors, pushed down only when they would collide. */
/** Notes beside one paragraph before the rest folds into "+n". */
const NOTES_PER_BLOCK = 3;

type MarginItem =
  | { kind: "note"; note: BookNote }
  | { kind: "more"; block: string; count: number };

function Margin({ notes, page }: { notes: BookNote[]; page: string }) {
  const book = useBook();
  const ref = useRef<HTMLElement>(null);
  const reduced = book.reduced;
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set());
  // A paragraph with many links shows its first notes and "+n"; the active note
  // always shows, so a hovered mention never points at nothing.
  const items: MarginItem[] = [];
  const byBlock = new Map<string, BookNote[]>();
  for (const note of notes) {
    const list = byBlock.get(note.block);
    if (list) list.push(note);
    else byBlock.set(note.block, [note]);
  }
  for (const [block, list] of byBlock) {
    if (list.length <= NOTES_PER_BLOCK + 1 || opened.has(block)) {
      list.forEach((note) => items.push({ kind: "note", note }));
      continue;
    }
    const shown = list.filter(
      (note, i) => i < NOTES_PER_BLOCK || note.id === book.activeNote,
    );
    shown.forEach((note) => items.push({ kind: "note", note }));
    items.push({ kind: "more", block, count: list.length - shown.length });
  }
  const layoutKey = items
    .map((item) => (item.kind === "note" ? item.note.id : `+${item.block}`))
    .join("|");

  useLayoutEffect(() => {
    const margin = ref.current;
    const spread = margin?.closest<HTMLElement>(".book-spread");
    const leaf = spread?.querySelector<HTMLElement>(".book-leaf");
    if (!margin || !spread || !leaf) return;
    margin.removeAttribute("data-placed");
    const place = () => {
      const base = offsetWithin(margin, spread);
      const els = [...margin.querySelectorAll<HTMLElement>(".book-note")];
      const wants = els.map((el) => {
        const id = el.dataset.noteId ?? "";
        const anchor =
          leaf.querySelector<HTMLElement>(`[data-note="${CSS.escape(id)}"]`) ??
          leaf.querySelector<HTMLElement>(
            `[data-block="${CSS.escape(el.dataset.block ?? "")}"]`,
          );
        return anchor ? offsetWithin(anchor, spread) - base - NOTE_LIFT : 0;
      });
      const heights = els.map((el) => el.offsetHeight);
      // Down: no note above its anchor, none overlapping the one before.
      const tops: number[] = [];
      wants.forEach((want, i) => {
        const floor = i ? tops[i - 1] + heights[i - 1] + NOTE_GAP : 0;
        tops.push(Math.max(want, floor));
      });
      // Up: notes pushed into a run settle around their anchors as a group. A run
      // rises by its notes' mean displacement, never into the run before it.
      let start = 0;
      for (let i = 1; i <= els.length; i++) {
        const touching =
          i < els.length &&
          tops[i] <= tops[i - 1] + heights[i - 1] + NOTE_GAP + 0.5;
        if (touching) continue;
        const run = tops.slice(start, i);
        const pushed =
          run.reduce((sum, top, k) => sum + top - wants[start + k], 0) /
          run.length;
        const above = start
          ? tops[start - 1] + heights[start - 1] + NOTE_GAP
          : Number.NEGATIVE_INFINITY;
        // No note of the run may end up more than NOTE_RISE above its own anchor.
        const slack = Math.min(
          ...run.map((top, k) => top - wants[start + k] + NOTE_RISE),
        );
        const rise = Math.max(0, Math.min(pushed, slack, tops[start] - above));
        for (let k = start; k < i; k++) tops[k] -= rise;
        start = i;
      }
      els.forEach((el, i) => {
        el.style.transform = `translateY(${Math.round(tops[i])}px)`;
      });
      const last = els.length - 1;
      margin.style.minBlockSize =
        last >= 0 ? `${Math.ceil(tops[last] + heights[last])}px` : "0px";
    };
    place();
    const settled = requestAnimationFrame(() =>
      margin.setAttribute("data-placed", ""),
    );
    const resize = new ResizeObserver(place);
    resize.observe(leaf);
    margin
      .querySelectorAll(".book-note")
      .forEach((note) => resize.observe(note));
    void document.fonts?.ready.then(place);

    // Notes ink in once, as their anchor scrolls into view; without the
    // observer they stand inked from the start.
    if (typeof IntersectionObserver === "undefined") {
      margin
        .querySelectorAll<HTMLElement>(".book-note")
        .forEach((note) => (note.dataset.inked = "true"));
      return () => {
        cancelAnimationFrame(settled);
        resize.disconnect();
      };
    }
    const seen = new IntersectionObserver((entries) => {
      let order = 0;
      for (const entry of entries) {
        const note = entry.target as HTMLElement;
        if (!entry.isIntersecting || note.dataset.inked) continue;
        note.dataset.inked = "true";
        inkIn(note, order++, reduced);
        seen.unobserve(note);
      }
    });
    margin.querySelectorAll(".book-note").forEach((note) => seen.observe(note));
    return () => {
      cancelAnimationFrame(settled);
      resize.disconnect();
      seen.disconnect();
    };
  }, [notes, page, reduced, layoutKey]);

  return (
    <aside
      ref={ref}
      className="book-margin"
      aria-label={book.t("ui.wiki-src-themes-book.leaf-notes")}
    >
      {items.map((item) =>
        item.kind === "more" ? (
          <div
            key={`more:${item.block}`}
            className="book-note book-note--more"
            data-note-id={`more:${item.block}`}
            data-block={item.block}
          >
            <button
              type="button"
              className="book-note__more"
              aria-label={book.t("ui.wiki-src-themes-book.leaf-n-more-notes", {
                n: item.count,
              })}
              onClick={() =>
                setOpened((current) => new Set(current).add(item.block))
              }
            >
              +{book.num(item.count)}
            </button>
          </div>
        ) : (
          <MarginNote key={item.note.id} note={item.note} />
        ),
      )}
    </aside>
  );
}

function MarginNote({ note }: { note: BookNote }) {
  const book = useBook();
  return (
    <div
      className="book-note"
      data-note-id={note.id}
      data-block={note.block}
      data-kind={note.kind}
      data-active={book.activeNote === note.id || undefined}
      onMouseEnter={() => book.hover(note.id)}
      onMouseLeave={() => book.hover(null)}
      onFocus={() => book.hover(note.id)}
      onBlur={() => book.hover(null)}
    >
      <NoteCard note={note} />
    </div>
  );
}

/**
 * The hairline from a mention to its note. It runs through the gutter only (the
 * mention itself is lit in the text), starts at the text column's edge on the
 * mention's line and draws in towards the note; a new mention restarts it.
 */
function Thread({
  active,
  from,
}: {
  active: string | null;
  from: HTMLElement | null;
}) {
  const [path, setPath] = useState<{ d: string; x: number; y: number } | null>(
    null,
  );
  const ref = useRef<SVGSVGElement>(null);
  useLayoutEffect(() => {
    const svg = ref.current;
    const spread = svg?.closest<HTMLElement>(".book-spread");
    const leaf = spread?.querySelector<HTMLElement>(".book-leaf__body");
    if (!active || !svg || !spread || !leaf) {
      setPath(null);
      return;
    }
    const note = spread.querySelector<HTMLElement>(
      `.book-margin [data-note-id="${CSS.escape(active)}"]`,
    );
    const anchor =
      from && from.isConnected && leaf.contains(from)
        ? from
        : leaf.querySelector<HTMLElement>(
            `[data-note="${CSS.escape(active)}"]`,
          );
    if (!note || !anchor) {
      setPath(null);
      return;
    }
    const box = spread.getBoundingClientRect();
    const rects = anchor.getClientRects();
    const line = rects[rects.length - 1] ?? anchor.getBoundingClientRect();
    const text = leaf.getBoundingClientRect();
    const card = note.getBoundingClientRect();
    // From the end of the mention, just under its line (an underline that runs on),
    // to the column's edge, then a soft curve to the note's first line.
    const sx = line.right - box.left;
    const y0 = line.bottom - box.top + 3;
    const x0 = text.right - box.left + 8;
    const x1 = card.left - box.left - 6;
    const y1 = card.top - box.top + 14;
    const bend = Math.max(12, (x1 - x0) / 2);
    setPath({
      d: `M ${sx} ${y0} H ${x0} C ${x0 + bend} ${y0}, ${x1 - bend} ${y1}, ${x1} ${y1}`,
      x: x1,
      y: y1,
    });
  }, [active, from]);
  return (
    <svg ref={ref} className="book-thread" aria-hidden="true">
      {path ? (
        <g key={`${active}:${path.d}`}>
          <path d={path.d} pathLength={1} />
          <circle cx={path.x} cy={path.y} r={2.5} />
        </g>
      ) : null}
    </svg>
  );
}

type LeafProps = {
  page: Page;
  from?: string;
  thread: { active: string | null; from: HTMLElement | null };
  titleRef: React.Ref<HTMLHeadingElement>;
  bodyRef: React.Ref<HTMLDivElement>;
  /** Edit, History and Ask under the title on a phone, where the bar has no room. */
  actions?: ReactNode;
  /** The in-place editor, drawn where the body stands. */
  editor?: ReactNode;
  /** The title and lead while the page is edited: editable for a new page. */
  editHead?: { title: ReactNode; lead: ReactNode };
  /** What the host measured about the wiki, above the page. */
  notes?: ReactNode;
};

/** A wiki page as a spread: the leaf with its text, the margin with its notes. */
export const PageSpread = forwardRef<HTMLDivElement, LeafProps>(
  function PageSpread(
    {
      page,
      from,
      thread,
      titleRef,
      bodyRef,
      actions,
      editor,
      editHead,
      notes: hostNotes,
    },
    ref,
  ) {
    const book = useBook();
    const { t, locale } = book;
    const wiki = useWiki();
    const notes = notesOf(wiki, page);
    // The records the front matter names stand under the title; a record the
    // text mentions has its note in the margin as well.
    // The records the front matter names; one the registry does not hold stays
    // listed, marked, so the reader sees the page claims more than exists.
    const records = page.records.map((id) => ({
      id,
      record: wikiRecord(wiki, id),
    }));
    const backlinks = backlinksIn(wiki, page.path);
    const linked = useCapped(backlinks);
    const next = nextReadOf(wiki, page, from);
    const notesBy = (block: string) =>
      notes.filter((note) => note.block === block);
    return (
      <div ref={ref} className="book-spread">
        <article
          className="book-leaf"
          aria-labelledby="book-title"
          data-testid="wiki-article"
          {...{ [ARTICLE_ATTRIBUTE]: "" }}
        >
          <header className="book-head">
            {hostNotes}
            <Breadcrumbs
              className="book-eyebrow book-crumbs"
              aria-label={t("ui.wiki-src-themes-book.leaf-path")}
              crumbs={[
                {
                  key: "wiki",
                  label: t("ui.wiki-src-themes-book.leaf-wiki"),
                  onClick: () => book.go(null),
                },
                {
                  key: "category",
                  label: book.cat(page.category),
                  onClick: () => book.go(categoryRoute(page.category)),
                },
                { key: "path", label: page.path, mono: true },
              ]}
            />
            <h1 id="book-title" ref={titleRef} className="book-title">
              {editHead ? editHead.title : page.title}
            </h1>
            {editHead ? (
              <p className="book-lede">{editHead.lead}</p>
            ) : page.excerpt ? (
              <p className="book-lede">{page.excerpt}</p>
            ) : null}
            <p className="book-meta">
              <span className="book-meta__item" data-status={page.status}>
                <Dot tone={STATUS_TONE[page.status]} />
                {book.status(page)}
              </span>
              {page.author ? (
                <span className="book-meta__item">{page.author}</span>
              ) : null}
              {page.updatedAt ? (
                <span className="book-meta__item">
                  <time
                    dateTime={page.updatedAt}
                    title={t("ui.wiki-src-themes-book.leaf-reviewed")}
                  >
                    {t("ui.wiki-src-themes-book.leaf-reviewed-when", {
                      when: relativeTime(page.updatedAt, locale),
                    })}
                  </time>
                </span>
              ) : null}
              {page.words ? (
                <span className="book-meta__item">
                  {t("ui.wiki-src-themes-book.leaf-n-min-read", {
                    n: minutesOf(page),
                  })}
                </span>
              ) : null}
              {page.mirrored ? (
                <span className="book-meta__item book-meta__sync">
                  <span className="book-meta__mark">
                    <ConfluenceMark />
                  </span>
                  {t("ui.wiki-src-themes-book.leaf-mirrored-confluence")}
                </span>
              ) : null}
            </p>
            {records.length ? (
              <ul
                className="book-records"
                aria-label={t("ui.wiki-src-themes-book.leaf-records")}
              >
                {records.map(({ id, record }) =>
                  record ? (
                    <li key={id}>
                      <button
                        type="button"
                        className="book-records__item"
                        onClick={() => book.openRecord(id)}
                      >
                        <span className="book-records__id">{id}</span>
                        {record.total ? (
                          <span className="book-ratio">
                            {record.proven}/{record.total}
                          </span>
                        ) : null}
                      </button>
                    </li>
                  ) : (
                    <li key={id}>
                      <span
                        className="book-records__item"
                        data-dead=""
                        title={t(
                          "ui.wiki-src-themes-book.leaf-no-record-has-id",
                        )}
                      >
                        <span className="book-records__id">{id}</span>
                      </span>
                    </li>
                  ),
                )}
              </ul>
            ) : null}
            {actions ? (
              <div className="book-head__actions">{actions}</div>
            ) : null}
          </header>
          <div
            ref={bodyRef}
            className="book-leaf__body"
            data-editing={editor ? "" : undefined}
          >
            {editor ??
              page.blocks.map((block) => {
                const here = notesBy(block.id);
                return (
                  <div
                    key={block.id}
                    className="book-block"
                    data-block={block.id}
                    data-kind={block.kind}
                  >
                    <BlockBody block={block} />
                    {book.narrow && here.length ? (
                      <Footnotes notes={here} />
                    ) : null}
                  </div>
                );
              })}
          </div>
        </article>
        <footer className="book-end" hidden={!!editor}>
          {backlinks.length ? (
            <section
              className="book-end__section"
              aria-labelledby="book-backlinks"
            >
              <h2 id="book-backlinks" className="book-label">
                {t("ui.wiki-src-themes-book.leaf-linked")}
                {backlinks.length > linked.visible.length || !linked.folded ? (
                  <span className="book-label__count">
                    {book.num(backlinks.length)}
                  </span>
                ) : null}
              </h2>
              <div className="book-cards">
                {linked.visible.map((source) => (
                  <button
                    key={source.path}
                    type="button"
                    className="book-card"
                    onClick={() => book.go(source.path)}
                  >
                    <span className="book-card__eyebrow">
                      {book.cat(source.category)}
                    </span>
                    <span className="book-card__title">{source.title}</span>
                    {source.excerpt ? (
                      <span className="book-card__text">{source.excerpt}</span>
                    ) : null}
                  </button>
                ))}
              </div>
              {linked.rest > 0 ? (
                <Button
                  variant="quiet"
                  className="book-more"
                  onClick={linked.more}
                >
                  {linked.folded
                    ? t("ui.wiki-src-themes-book.leaf-all-n", {
                        n: backlinks.length,
                      })
                    : t("ui.wiki-src-themes-book.leaf-n-more", {
                        n: linked.rest,
                      })}
                </Button>
              ) : null}
            </section>
          ) : null}
          {next ? (
            <button
              type="button"
              className="book-next"
              onClick={() => book.go(next.path)}
            >
              <span className="book-label">
                {t("ui.wiki-src-themes-book.leaf-read-next")}
              </span>
              <span className="book-next__title">
                {next.title}
                <Icon name="forward" size={32} />
              </span>
              {next.excerpt ? (
                <span className="book-next__text">{next.excerpt}</span>
              ) : null}
            </button>
          ) : null}
        </footer>
        {book.narrow || editor ? null : (
          <>
            <Margin notes={notes} page={page.path} />
            <Thread active={thread.active} from={thread.from} />
          </>
        )}
      </div>
    );
  },
);

type StartProps = {
  titleRef: React.Ref<HTMLHeadingElement>;
  bodyRef: React.Ref<HTMLDivElement>;
  /** What the host measured about the wiki, above the contents. */
  notes?: ReactNode;
};

/** Pages of a part on the front matter: the newest few, then "All n". */
const PART_PAGES = 6;
const RECENT_MARGIN = 8;

const FILTERS: { key: PageFilter; label: string }[] = [
  { key: "draft", label: "ui.wiki-src-themes-book.leaf-drafts" },
  { key: "outdated", label: "ui.wiki-src-themes-book.leaf-outdated" },
  { key: "broken", label: "ui.wiki-src-themes-book.leaf-broken-links" },
];

/** Status chips; a status no page has gets no chip. */
function FilterChips({
  counts,
  filter,
  onFilter,
}: {
  counts: Record<PageFilter, number>;
  filter: PageFilter | null;
  onFilter: (filter: PageFilter | null) => void;
}) {
  const { t } = useBook();
  const shown = FILTERS.filter(({ key }) => counts[key] > 0);
  if (!shown.length) return null;
  return (
    <div
      className="book-filters"
      role="group"
      aria-label={t("ui.wiki-src-themes-book.leaf-page-status")}
    >
      {shown.map(({ key, label }) => (
        <Chip
          key={key}
          pressed={filter === key}
          count={counts[key]}
          onPressedChange={(pressed) => onFilter(pressed ? key : null)}
        >
          {t(label)}
        </Chip>
      ))}
    </div>
  );
}

function RecentList({ count }: { count: number }) {
  const book = useBook();
  const wiki = useWiki();
  return (
    <ol className="book-recent">
      {recentlyChanged(wiki, count).map((page) => (
        <li key={page.path}>
          <button
            type="button"
            className="book-recent__item"
            onClick={() => book.go(page.path)}
          >
            <span className="book-recent__title">{page.title}</span>
            <span className="book-recent__meta">
              {[page.author, relativeTime(page.updatedAt ?? "", book.locale)]
                .filter(Boolean)
                .join(" · ")}
            </span>
          </button>
        </li>
      ))}
    </ol>
  );
}

/**
 * The wiki's front matter, like a book's contents: one part per category with its
 * newest pages and "All n", the pages changed last in the margin, and a chip per
 * status that some pages have. It reads the same at 8 pages and at 500.
 */
export const StartSpread = forwardRef<HTMLDivElement, StartProps>(
  function StartSpread({ titleRef, bodyRef, notes }, ref) {
    const book = useBook();
    const wiki = useWiki();
    const { t, locale } = book;
    const counts = filterCounts(wiki.pages);
    return (
      <div ref={ref} className="book-spread book-spread--start">
        <article className="book-leaf" aria-labelledby="book-title">
          <header className="book-head">
            {notes}
            <p className="book-eyebrow">
              <span>
                {t("ui.wiki-src-themes-book.leaf-n-pages", {
                  n: wiki.pages.length,
                })}{" "}
                ·{" "}
                {t("ui.wiki-src-themes-book.leaf-n-records", {
                  n: wiki.records.length,
                })}
              </span>
            </p>
            <h1 id="book-title" ref={titleRef} className="book-title">
              {t("ui.wiki-src-themes-book.leaf-wiki")}
            </h1>
            <FilterChips
              counts={counts}
              filter={null}
              onFilter={(filter) =>
                filter && book.go(categoryRoute("*", filter))
              }
            />
          </header>
          <div ref={bodyRef} className="book-leaf__body book-contents">
            {book.narrow ? (
              <section className="book-contents__part">
                <h2 className="book-contents__cat">
                  {t("ui.wiki-src-themes-book.leaf-recently-changed")}
                </h2>
                <RecentList count={4} />
              </section>
            ) : null}
            {wiki.categories.map((category, index) => {
              const all = pagesOf(wiki, category.key);
              if (!all.length) return null;
              const newest = newestOf(all, PART_PAGES);
              return (
                <section key={category.key} className="book-contents__part">
                  <h2 className="book-contents__cat">
                    <span className="book-contents__num">
                      {toRoman(index + 1)}
                    </span>
                    {category.label}
                    <span className="book-contents__count">
                      {book.num(all.length)}
                    </span>
                  </h2>
                  <ul>
                    {newest.map((page) => (
                      <li key={page.path}>
                        <button
                          type="button"
                          className="book-entry"
                          onClick={() => book.go(page.path)}
                        >
                          <span className="book-entry__title">
                            {page.title}
                            {marked(page.status) ? (
                              <span className="book-entry__status">
                                <Dot tone={STATUS_TONE[page.status]} />
                                {book.status(page)}
                              </span>
                            ) : null}
                          </span>
                          {page.excerpt ? (
                            <span className="book-entry__text">
                              {page.excerpt}
                            </span>
                          ) : null}
                          {page.updatedAt ? (
                            <span className="book-entry__meta">
                              {relativeTime(page.updatedAt, locale)}
                            </span>
                          ) : null}
                        </button>
                      </li>
                    ))}
                  </ul>
                  {all.length > newest.length ? (
                    <button
                      type="button"
                      className="book-contents__all"
                      onClick={() => book.go(categoryRoute(category.key))}
                    >
                      {t("ui.wiki-src-themes-book.leaf-all-n", {
                        n: all.length,
                      })}
                      <Icon name="forward" size={16} />
                    </button>
                  ) : null}
                </section>
              );
            })}
          </div>
        </article>
        {book.narrow ? null : (
          <aside
            className="book-margin book-margin--start"
            aria-labelledby="book-recent"
          >
            <h2 id="book-recent" className="book-label">
              {t("ui.wiki-src-themes-book.leaf-recently-changed")}
            </h2>
            <RecentList count={RECENT_MARGIN} />
          </aside>
        )}
      </div>
    );
  },
);

type CategoryProps = StartProps & {
  /** A category key, or `*` for every page. */
  category: string;
  filter: PageFilter | null;
};

/**
 * Every page of a category in the Book's type: a table sorted by a click on its
 * header, status chips, folders as sub-headings, a field that narrows as one types.
 */
export const CategorySpread = forwardRef<HTMLDivElement, CategoryProps>(
  function CategorySpread({ titleRef, bodyRef, category, filter }, ref) {
    const book = useBook();
    const wiki = useWiki();
    const { t, locale } = book;
    const list = useCategoryList(wiki, category, filter);
    const header = (by: SortKey, label: string) => (
      <th
        scope="col"
        aria-sort={
          list.sort.by === by
            ? list.sort.dir === "asc"
              ? "ascending"
              : "descending"
            : undefined
        }
      >
        <button
          type="button"
          className="book-pages__sort"
          onClick={() => list.sortBy(by)}
        >
          {label}
          {list.sort.by === by ? (
            <Icon
              name={list.sort.dir === "asc" ? "up" : "down"}
              size={14}
              aria-hidden="true"
            />
          ) : null}
        </button>
      </th>
    );
    const title =
      category === "*"
        ? t("ui.wiki-src-themes-book.leaf-all-pages")
        : book.cat(category);
    return (
      <div ref={ref} className="book-spread book-spread--category">
        <article className="book-leaf" aria-labelledby="book-title">
          <header className="book-head">
            <p className="book-eyebrow">
              <span>
                {category === "*"
                  ? t("ui.wiki-src-themes-book.leaf-wiki")
                  : t("ui.wiki-src-themes-book.leaf-category")}
              </span>
              <span className="book-eyebrow__path">
                {t("ui.wiki-src-themes-book.leaf-n-pages", {
                  n: list.all.length,
                })}
              </span>
            </p>
            <h1 id="book-title" ref={titleRef} className="book-title">
              {title}
            </h1>
          </header>
          <div ref={bodyRef} className="book-leaf__body book-category">
            <div className="book-category__tools">
              {list.all.length >= ROWS_FIRST ? (
                <SearchField
                  className="book-category__find"
                  label={t("ui.wiki-src-themes-book.leaf-filter-pages")}
                  placeholder={t("ui.wiki-src-themes-book.leaf-filter-pages")}
                  value={list.query}
                  onValueChange={list.setQuery}
                />
              ) : null}
              <FilterChips
                counts={list.counts}
                filter={list.filter}
                onFilter={list.setFilter}
              />
            </div>
            <table className="book-pages">
              <thead>
                <tr>
                  {header("title", t("ui.wiki-src-themes-book.leaf-title"))}
                  <th scope="col" className="book-pages__status">
                    {t("ui.wiki-src-themes-book.leaf-status")}
                  </th>
                  {header("updated", t("ui.wiki-src-themes-book.leaf-updated"))}
                </tr>
              </thead>
              {list.folders.map(({ folder, pages, total, folded }) => (
                <tbody key={folder || "-"}>
                  {folder ? (
                    <tr className="book-pages__folder">
                      <th scope="rowgroup" colSpan={3}>
                        <button
                          type="button"
                          className="book-pages__fold"
                          aria-expanded={!folded}
                          onClick={() => list.toggleFolder(folder)}
                        >
                          <Icon name={folded ? "forward" : "down"} size={14} />
                          <span>{folderLabel(folder)}</span>
                          <span className="book-pages__count">
                            {book.num(total)}
                          </span>
                        </button>
                      </th>
                    </tr>
                  ) : null}
                  {pages.map((page) => (
                    <tr key={page.path}>
                      <td>
                        <button
                          type="button"
                          className="book-pages__open"
                          onClick={() => book.go(page.path)}
                        >
                          {page.title}
                        </button>
                      </td>
                      <td className="book-pages__status">
                        {marked(page.status) ? (
                          <span className="book-entry__status">
                            <Dot tone={STATUS_TONE[page.status]} />
                            {book.status(page)}
                          </span>
                        ) : null}
                      </td>
                      <td className="book-pages__date">
                        {page.updatedAt ? (
                          <time dateTime={page.updatedAt}>
                            {shortDate(page.updatedAt, locale)}
                          </time>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              ))}
            </table>
            {list.kept === 0 ? (
              <p className="book-category__empty">
                {t("ui.wiki-src-themes-book.leaf-no-page-matches")}
              </p>
            ) : null}
            {list.rest > 0 ? (
              <Button
                variant="quiet"
                className="book-more"
                onClick={list.showMore}
              >
                {t("ui.wiki-src-themes-book.leaf-n-more", { n: list.rest })}
              </Button>
            ) : null}
          </div>
        </article>
      </div>
    );
  },
);

function toRoman(n: number): ReactNode {
  return (
    ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"][n - 1] ??
    String(n)
  );
}

type MissingProps = StartProps & { path: string };

/** Pages offered beside a path nobody wrote: those that match its words. */
const NEAREST = 5;

/**
 * A place no page has: what was asked, the pages that come closest, and the
 * offer to write it.
 */
export const MissingSpread = forwardRef<HTMLDivElement, MissingProps>(
  function MissingSpread({ titleRef, bodyRef, path, notes }, ref) {
    const book = useBook();
    const wiki = useWiki();
    const { t } = book;
    const words = path
      .replace(/\.md$/, "")
      .replace(/^wiki:/, "")
      .split(/[^\p{L}\p{N}]+/u)
      .filter(Boolean);
    // Any one word may match; the pages that match most words come first.
    const scored = new Map<string, { page: Page; score: number }>();
    for (const word of words)
      for (const hit of rankPages(wiki, word)) {
        const known = scored.get(hit.page.path);
        scored.set(hit.page.path, {
          page: hit.page,
          score: (known?.score ?? 0) + hit.score,
        });
      }
    const nearest = [...scored.values()]
      .sort((a, b) => b.score - a.score)
      .slice(0, NEAREST)
      .map((hit) => hit.page);
    const writable = /\.md$/.test(path) && !path.startsWith("wiki:");
    return (
      <div ref={ref} className="book-spread book-spread--missing">
        <article
          className="book-leaf"
          aria-labelledby="book-title"
          data-testid="wiki-missing"
        >
          <header className="book-head">
            {notes}
            <p className="book-eyebrow">
              <span>{t("ui.wiki-src-themes-book.leaf-broken-link")}</span>
              <span className="book-eyebrow__path">{path}</span>
            </p>
            <h1 id="book-title" ref={titleRef} className="book-title">
              {t("ui.wiki-src-themes-book.leaf-no-page-here-yet")}
            </h1>
            {writable ? (
              <div className="book-head__actions">
                <Button
                  icon="plus"
                  data-wiki-edit=""
                  onClick={() => book.edit(path)}
                >
                  {t("ui.wiki-src-themes-book.leaf-create-page")}
                </Button>
              </div>
            ) : null}
          </header>
          <div ref={bodyRef} className="book-leaf__body book-contents">
            {nearest.length ? (
              <section className="book-contents__part">
                <h2 className="book-contents__cat">
                  {t("ui.wiki-src-themes-book.leaf-closest-pages")}
                </h2>
                <ul>
                  {nearest.map((page) => (
                    <li key={page.path}>
                      <button
                        type="button"
                        className="book-entry"
                        onClick={() => book.go(page.path)}
                      >
                        <span className="book-entry__title">{page.title}</span>
                        <span className="book-entry__text">{page.path}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
          </div>
        </article>
      </div>
    );
  },
);
