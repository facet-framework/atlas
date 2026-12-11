/**
 * The real wiki as both layouts read it: a page's state from its front matter
 * (an unknown value as written, none as none), references resolved against the
 * records and the other pages, the dead ones with their reason, links both ways,
 * and search ranked title first.
 */

import { derive } from "../derive";
import { taskflowModel } from "../model/fixtures";
import legacy from "../../../plugins/wiki/internal/wiki/locales/de.json";
import { buildWiki } from "../../../plugins/wiki/src/model/model";
import {
  backlinksIn,
  buildView,
  mentionsIn,
  outlinksOf,
  rankPages,
  wikiPage,
  type ViewInline,
  type Wiki,
} from "../../../plugins/wiki/src/themes/view";

const PAGES: Record<string, string> = {
  "guide/start.md": [
    "---",
    "title: Getting started",
    "status: maintained",
    "reviewed: 2026-11-02",
    "owner:",
    "  team: docs",
    "records:",
    "  - tasks/create/quick-add",
    "---",
    "",
    "Read [adding a task](atlas:record/tasks/create/quick-add) first, then",
    "[the sync page](atlas:wiki/guide/sync) and [a lost page](atlas:wiki/guide/gone).",
    "",
    "It must [add a task](atlas:promise/tasks/create/quick-add#task-added).",
  ].join("\n"),
  "guide/sync.md": [
    "---",
    "title: Sync offline",
    `status: ${legacy.status.draft}`,
    "---",
    "",
    "Queued changes wait for the network. Back to [the start](atlas:wiki/guide/start).",
  ].join("\n"),
  "guide/notes.md": [
    "---",
    "title: Loose notes",
    "status: wip",
    "---",
    "",
    "Started a sync idea.",
  ].join("\n"),
  "guide/plain.md": "# Plain\n\nNo front matter, nothing about sync.\n",
};

function wikiOf(pages = PAGES): Wiki {
  const source = {
    dir: "docs/wiki",
    pages,
    addresses: Object.fromEntries(
      Object.keys(pages).map((path) => [path, `wiki:${path.replace(/\.md$/, "")}`]),
    ),
  };
  return buildView({ v: derive(taskflowModel()), wiki: buildWiki(source) }, "Wiki");
}

const inlinesOf = (wiki: Wiki, path: string): ViewInline[] =>
  wikiPage(wiki, path)!.blocks.flatMap((block) =>
    block.kind === "paragraph" ? block.inlines : [],
  );

describe("a page's state", () => {
  const wiki = wikiOf();

  it("reads the four states, the legacy German values included", () => {
    expect(wikiPage(wiki, "guide/start.md")).toMatchObject({
      status: "maintained",
      updatedAt: "2026-11-02",
      author: "docs",
      records: ["tasks/create/quick-add"],
    });
    expect(wikiPage(wiki, "guide/sync.md")?.status).toBe("draft");
  });

  it("shows an unknown value as written and never calls a page current", () => {
    expect(wikiPage(wiki, "guide/notes.md")).toMatchObject({
      status: "unknown",
      rawStatus: "wip",
    });
    const plain = wikiPage(wiki, "guide/plain.md")!;
    expect(plain.status).toBe("unknown");
    expect(plain.rawStatus).toBeUndefined();
    expect(wiki.pages.map((page) => page.status)).not.toContain("current");
  });

  it("leaves a date and an author absent when the page names none", () => {
    expect(wikiPage(wiki, "guide/plain.md")).toMatchObject({
      updatedAt: null,
      author: null,
    });
  });
});

describe("references", () => {
  const wiki = wikiOf();

  it("resolves records, scenarios and pages against the project", () => {
    const inlines = inlinesOf(wiki, "guide/start.md");
    expect(inlines).toContainEqual(
      expect.objectContaining({ kind: "record", id: "tasks/create/quick-add" }),
    );
    expect(inlines).toContainEqual(
      expect.objectContaining({
        kind: "scenario",
        record: "tasks/create/quick-add",
        scenario: "task-added",
      }),
    );
    expect(inlines).toContainEqual(
      expect.objectContaining({ kind: "wiki", path: "guide/sync.md" }),
    );
  });

  it("keeps a dead link with the reason it is dead and counts it", () => {
    const dead = inlinesOf(wiki, "guide/start.md").find(
      (inline) => inline.kind === "wiki" && inline.path === null,
    );
    expect(dead).toMatchObject({ label: "a lost page", target: "wiki/guide/gone" });
    expect(dead && "why" in dead ? dead.why : "").not.toBe("");
    expect(wikiPage(wiki, "guide/start.md")?.dead).toBe(1);
  });

  it("links both ways and names the pages that mention a record", () => {
    expect(backlinksIn(wiki, "guide/start.md").map((page) => page.path)).toEqual(["guide/sync.md"]);
    expect(outlinksOf(wikiPage(wiki, "guide/start.md")!).map((link) => link.label)).toEqual(
      expect.arrayContaining(["the sync page"]),
    );
    expect(mentionsIn(wiki, "tasks/create/quick-add").map((page) => page.path)).toEqual([
      "guide/start.md",
    ]);
  });
});

describe("search", () => {
  const wiki = wikiOf();

  it("ranks a title word before a body mention, and needs every word", () => {
    const hits = rankPages(wiki, "sync");
    expect(hits[0]).toMatchObject({ field: "title", page: { path: "guide/sync.md" } });
    expect(hits.slice(1).every((hit) => hit.score < hits[0].score)).toBe(true);
    expect(hits.map((hit) => hit.page.path).sort()).toEqual([
      "guide/notes.md",
      "guide/plain.md",
      "guide/start.md",
      "guide/sync.md",
    ]);
    expect(rankPages(wiki, "sync network").map((hit) => hit.page.path)).toEqual(["guide/sync.md"]);
    expect(rankPages(wiki, "")).toEqual([]);
  });

  it("names where the best match sits", () => {
    const [first] = rankPages(wiki, "getting");
    expect(first).toMatchObject({ field: "title" });
    expect(first.page.path).toBe("guide/start.md");
  });
});
