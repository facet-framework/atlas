/**
 * What the editor's reference picker offers: the wiki's pages, the registry's
 * records and scenarios and the glossary's terms, matched against a query.
 *
 * @facet: customization/documents/wiki-plugin
 * @facet-role: related
 */

import type { AtlasRef } from "./markdown";
import { rankPages, recentIn, type Wiki } from "./view";

/** What a picker lists; `mention` (typed `@`) lists records and their scenarios. */
export type PickKind = "page" | "record" | "scenario" | "term" | "mention";

/** The most items a picker draws; typing narrows the rest. */
export const PICK_CAP = 24;

export type PickItem = {
  key: string;
  kind: "page" | "record" | "scenario" | "term";
  ref: AtlasRef;
  /** The label a reference gets when no text was selected. */
  title: string;
  /** A second line: excerpt, summary, scenario sentence or definition. */
  sub: string;
  /** A short mark at the start of the line: category, record id. */
  eyebrow?: string;
  /** The group heading the item stands under (the record of a scenario). */
  group?: string;
  lifecycle?: string;
  proven?: { proven: number; total: number };
  /** For a scenario: whether a test proves it. */
  isProven?: boolean;
};

/** A scenario id as words: `typo-tolerance` → "Typo tolerance". */
export function scenarioTitle(id: string): string {
  const words = id.replace(/-/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export type PickLabels = {
  category: (key: string) => string;
  /** Group headings when one list holds two kinds. */
  records: string;
  scenarios: string;
};

const pageItem = (
  page: Wiki["pages"][number],
  labels: PickLabels,
): PickItem => ({
  key: `page:${page.path}`,
  kind: "page",
  ref: { kind: "wiki", path: page.linkTarget },
  title: page.title,
  sub: page.excerpt,
  eyebrow: page.path,
  group: labels.category(page.category),
});

type Scored = { item: PickItem; hay: string; title: string };
const cache = new WeakMap<Wiki, { records: Scored[]; scenarios: Scored[] }>();

/** Records and scenarios of a wiki as picker items, built once per wiki. */
function itemsOf(wiki: Wiki) {
  const known = cache.get(wiki);
  if (known) return known;
  const records: Scored[] = wiki.records.map((record) => {
    const item: PickItem = {
      key: `record:${record.id}`,
      kind: "record",
      ref: { kind: "record", id: record.id },
      title: record.label,
      sub: record.summary,
      eyebrow: record.id,
      lifecycle: record.lifecycle,
      proven: { proven: record.proven, total: record.total },
    };
    return {
      item,
      title: item.title.toLowerCase(),
      hay: `${record.id} ${record.summary}`.toLowerCase(),
    };
  });
  const scenarios: Scored[] = wiki.records.flatMap((record) =>
    record.scenarios.map((scenario) => {
      const item: PickItem = {
        key: `scenario:${record.id}#${scenario.id}`,
        kind: "scenario",
        ref: { kind: "promise", record: record.id, scenario: scenario.id },
        title: scenarioTitle(scenario.id),
        sub: scenario.text,
        eyebrow: record.id,
        group: record.id,
        isProven: scenario.proven,
      };
      return {
        item,
        title: item.title.toLowerCase(),
        hay: `${record.id} ${scenario.id} ${scenario.text}`.toLowerCase(),
      };
    }),
  );
  const built = { records, scenarios };
  cache.set(wiki, built);
  return built;
}

/** Title hits before id or text hits; every word must match somewhere. */
function rank(list: Scored[], words: string[]): PickItem[] {
  if (!words.length) return list.map(({ item }) => item);
  const hits: { item: PickItem; score: number }[] = [];
  for (const entry of list) {
    let score = 0;
    for (const word of words) {
      if (entry.title.startsWith(word)) score += 16;
      else if (entry.title.includes(word)) score += 10;
      else if (entry.hay.includes(word)) score += 2;
      else {
        score = -1;
        break;
      }
    }
    if (score >= 0) hits.push({ item: entry.item, score });
  }
  return hits.sort((a, b) => b.score - a.score).map(({ item }) => item);
}

function terms(wiki: Wiki, words: string[]): PickItem[] {
  const all = wiki.terms.map((term) => ({
    item: {
      key: `term:${term.term}`,
      kind: "term" as const,
      ref: { kind: "term" as const, term: term.term },
      title: term.term,
      sub: term.definition,
    },
    title: term.term.toLowerCase(),
    hay: term.definition.toLowerCase(),
  }));
  return rank(all, words);
}

/**
 * The items of a kind for `query`, ranked like the wiki search, at most `PICK_CAP`.
 * `total` says how many matched, so the list can say that typing narrows the rest.
 */
export function pickItems(
  wiki: Wiki,
  kind: PickKind,
  query: string,
  labels: PickLabels,
): { items: PickItem[]; total: number } {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const cut = (list: PickItem[]) => ({
    items: list.slice(0, PICK_CAP),
    total: list.length,
  });
  if (kind === "page") {
    const pages = words.length
      ? rankPages(wiki, query).map((hit) => hit.page)
      : recentIn(wiki, PICK_CAP);
    return cut(pages.map((page) => pageItem(page, labels)));
  }
  if (kind === "term") return cut(terms(wiki, words));
  const { records, scenarios } = itemsOf(wiki);
  if (kind === "record") return cut(rank(records, words));
  if (kind === "scenario") return cut(rank(scenarios, words));
  // `@`: records and scenarios, each kind under its heading, half the room each.
  const found = rank(records, words);
  const steps = rank(scenarios, words);
  const half = PICK_CAP / 2;
  const take = (list: PickItem[], room: number, group: string) =>
    list.slice(0, room).map((item) => ({ ...item, group }));
  const recordRoom = Math.max(half, PICK_CAP - steps.length);
  return {
    items: [
      ...take(found, recordRoom, labels.records),
      ...take(
        steps,
        PICK_CAP - Math.min(found.length, recordRoom),
        labels.scenarios,
      ),
    ],
    total: found.length + steps.length,
  };
}
