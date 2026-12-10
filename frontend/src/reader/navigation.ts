import type { WorkspaceRecordsView } from "@/workspace-address";
import { contents } from "@/screens";
import type { FacetText } from "@/screens/text";
import type { FacetRecord } from "@/model";
import germanNavigation from "./locales/de.json";
import type { DomainView } from "./derive-reader";
import { href, type Route } from "./route";

export type Destination = { id: string; label: string; description: string };
export type NavigationTarget = Destination & {
  path: string;
  workspace?: string;
  records?: WorkspaceRecordsView;
  role?: string;
  missingTests?: boolean;
  rawYaml?: boolean;
};

type ContentKind = Pick<contents.ContentKind, "key" | "label" | "desc">;
type PluginArea = { key: string; label: string };

// @facet: assistance/conversations/atlas-navigation
// @facet-role: primary
export function atlasDestinations(
  t: FacetText["t"],
  domains: readonly DomainView[],
  records: readonly FacetRecord[],
  kinds: readonly ContentKind[],
  pluginAreas: readonly PluginArea[],
  roles: readonly { key: string; name: string; purpose: string }[],
): NavigationTarget[] {
  const targets = new Map<string, NavigationTarget>();
  const add = (id: string, route: Route, label: string, description = "", role?: string) => {
    if (!/^[a-zA-Z0-9._:/-]{1,180}$/.test(id)) return;
    targets.set(id, {
      id,
      path: href(route),
      role,
      label: [...label].slice(0, 160).join(""),
      description: [...description].slice(0, 240).join(""),
    });
  };
  add(
    "overview",
    { area: "overview" },
    t("shell.nav.item.overview"),
    "Project overview and entry point",
  );
  for (const role of roles) {
    const aliases =
      role.key === "leadership" ? `Leadership, management, ${germanNavigation.leadership}. ` : "";
    add(
      `overview-role:${role.key}`,
      { area: "overview" },
      `${t("shell.nav.item.overview")} · ${role.name}`,
      aliases + role.purpose,
      role.key,
    );
  }
  add(
    "product",
    { area: "product" },
    t("shell.nav.item.product"),
    "Product map, domains, capabilities and their features. Use for a feature overview.",
  );
  add(
    "records",
    { area: "records" },
    t("shell.nav.item.records"),
    "Show all FACET records and clear an active Records filter. Search and filter by type, lifecycle and evidence.",
  );
  add(
    "records:missing-tests",
    { area: "records" },
    "Records with missing tests",
    `Records that have at least one scenario without a linked test. ${germanNavigation.missingTests}`,
  );
  const missingTests = targets.get("records:missing-tests");
  if (missingTests) missingTests.missingTests = true;
  add(
    "contents",
    { area: "contents" },
    t("shell.nav.item.contents"),
    "Catalogue of project contents",
  );
  add(
    "glossary",
    { area: "glossary" },
    t("shell.nav.item.glossary"),
    "Look up project and FACET terms and definitions.",
  );
  add("settings", { area: "settings" }, t("ui.reader.navigation-settings"), "Configure Atlas.");
  for (const kind of kinds) {
    add(`contents:${kind.key}`, { area: "contents", kind: kind.key }, kind.label, kind.desc);
  }
  for (const area of pluginAreas) {
    add(`plugin:${area.key}`, { area: "plugin", plugin: area.key, rest: "" }, area.label);
  }
  for (const section of contents.SETTINGS_SECTIONS) {
    const sectionName = contents.sectionLabel(section, t) ?? section.key;
    add(
      `settings:${section.key}`,
      { area: "settings", section: section.key },
      sectionName,
      t(section.sub),
    );
  }
  for (const domain of domains) {
    add(`domain:${domain.id}`, { area: "domain", domain: domain.id }, domain.title, domain.purpose);
    for (const cap of domain.capabilities) {
      add(
        `capability:${domain.id}/${cap.id}`,
        {
          area: "capability",
          domain: domain.id,
          capability: cap.id,
        },
        cap.title,
        cap.purpose,
      );
    }
  }
  for (const record of records) {
    add(
      `record:${record.id}`,
      { area: "record", id: record.id },
      `FACET record: ${[record.declaredLabel, (record.seg.at(-1) ?? record.id).replaceAll("-", " ")]
        .filter(Boolean)
        .join(" · ")}`,
      record.summary,
    );
  }
  return [...targets.values()];
}

const productRequestBefore = new RegExp(germanNavigation.productRequestBefore);
const productRequestAfter = new RegExp(germanNavigation.productRequestAfter);
const workspaceFollowup = new RegExp(germanNavigation.workspaceFollowup, "i");

/** Resolve an explicit request to open a named workspace's Product page. */
export function requestedWorkspaceProduct(question: string): string | undefined {
  const request = question
    .normalize("NFKC")
    .trim()
    .toLowerCase()
    .replace(/[.!?]+$/, "")
    .replace(/\s+/g, " ");
  const german = productRequestBefore.exec(request) ?? productRequestAfter.exec(request);
  const english =
    /^(?:please )?(?:show me|open) (?:the )?(.+?)(?:'s)? product (?:page|view)$/.exec(request) ??
    /^(?:please )?(?:show me|open) (?:the )?product (?:page|view) (?:for|of|in workspace) (.+)$/.exec(
      request,
    );
  return (german?.[1] ?? english?.[1])?.replace(/^["„“»]+|["„“»«]+$/g, "");
}

/** Static pages can be opened in another workspace before its corpus is loaded. */
export function workspaceDestinations(
  local: readonly NavigationTarget[],
  workspaces: readonly { id: string; name: string; problem?: string; limitExceeded?: boolean }[],
): NavigationTarget[] {
  const available = workspaces.filter(
    (workspace) => !workspace.problem && !workspace.limitExceeded,
  );
  if (available.length < 2) return [];
  return available.flatMap(({ id, name }) =>
    local
      .filter((target) =>
        ["product", "overview", "records", "records:missing-tests"].includes(target.id),
      )
      .map((target) => ({
        ...target,
        id: `workspace:${id}:${target.id}`,
        workspace: id,
        records:
          target.id === "records:missing-tests"
            ? "missing-tests"
            : target.id === "records"
              ? "all"
              : undefined,
        label: `${target.label} · ${name}`.slice(0, 160),
        description:
          `Open ${target.id} in workspace ${name.replace(/^facet-/, "")}. ${target.id === "product" ? germanNavigation.product : ""} ${target.description}`.slice(
            0,
            240,
          ),
      })),
  );
}

/**
 * A short workspace-only follow-up on the records list carries the current view
 * across. Resolve it from the visible list and catalogue, never from chat prose.
 */
export function recordsWorkspaceFollowup(
  question: string,
  workspaces: readonly { id: string; name: string; problem?: string; limitExceeded?: boolean }[],
): string | undefined {
  const request = question.normalize("NFKC").trim();
  const match =
    workspaceFollowup.exec(request) ??
    /^(?:and )?(?:those )?(?:from|for) (.+?)[.!?]*$/i.exec(request);
  if (!match) return;
  const name = match[1].toLowerCase().replace(/^workspace /, "");
  const available = workspaces.filter(
    (workspace) => !workspace.problem && !workspace.limitExceeded,
  );
  if (available.length < 2) return;
  const exact = available.filter((workspace) => workspace.name.toLowerCase() === name);
  const candidates = exact.length
    ? exact
    : available.filter(
        (workspace) => workspace.name.toLowerCase().replace(/^facet[ -]/, "") === name,
      );
  if (candidates.length === 1) return candidates[0].id;
}

const words = (value: string) => value.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [];

// Permit one missing, extra or mistyped letter in longer search terms.
function nearWord(a: string, b: string): boolean {
  if (a.length < 5 || b.length < 5 || Math.abs(a.length - b.length) > 1) return false;
  const [short, long] = a.length > b.length ? [b, a] : [a, b];
  let at = 0;
  while (at < short.length && short[at] === long[at]) at++;
  return short.slice(at + (short.length === long.length ? 1 : 0)) === long.slice(at + 1);
}

// Keep Atlas's fixed menu and prefer matching project entries in large registries.
export function destinationsFor(targets: readonly NavigationTarget[], question: string) {
  const query = new Set(words(question));
  const named = new Set(
    (question.toLowerCase().match(/[\p{L}\p{N}._/-]+/gu) ?? []).map((word) =>
      word.replace(/\.+$/, ""),
    ),
  );
  const rawYaml = query.delete("yaml");
  const wantsRecord = rawYaml || query.has("record") || query.has("records");
  if (germanNavigation.search.split(" ").some((word) => query.has(word))) {
    query.add("search");
  }
  query.delete("record");
  query.delete("records");
  return targets
    .map((target) => {
      const match = new Set(words(`${target.id} ${target.label} ${target.description}`));
      const fixed = !/^(?:record|domain|capability):/.test(target.id);
      const score = [...query].reduce(
        (rank, word) =>
          rank + (match.has(word) ? 2 : [...match].some((term) => nearWord(word, term)) ? 1 : 0),
        0,
      );
      const record = target.id.startsWith("record:");
      const namedRecord = record && named.has(target.id.slice("record:".length).toLowerCase());
      const recordMatch = wantsRecord && record && score > 0;
      return {
        target,
        rank: (namedRecord ? 30000 : fixed ? 20000 : recordMatch ? 10000 : 0) + score,
      };
    })
    .sort((a, b) => b.rank - a.rank)
    .slice(0, 100)
    .map(({ target }) =>
      rawYaml && target.id.startsWith("record:") ? { ...target, rawYaml: true } : target,
    );
}
