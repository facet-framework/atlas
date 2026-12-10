import { workspaceAddress, workspaceID } from "@/workspace-address";
/** Places in Atlas and their addresses. */

/** The Overview's address, the root every other place hangs under. */
export const ROOT = "/";

/** The segment between a record id and the section of its page:
 * `/record/<id>/-/<section>`. A record id never has "-" as a segment. */

export const SECTION_MARK = "-";

/** The content kind listing the scanned files; one file's place hangs under it:
 * `/contents/files/<path>`. */
export const FILES_KIND = "files";

export type Route =
  | { area: "overview" }
  | { area: "product" }
  | { area: "domain"; domain: string }
  | { area: "capability"; domain: string; capability: string }
  | { area: "records" }
  | { area: "record"; id: string; section?: string }
  | { area: "contents"; kind?: string; file?: string }
  | { area: "glossary"; term?: string }
  | { area: "settings"; section?: string }
  | { area: "plugin"; plugin: string; rest: string }
  | { area: "ask"; session?: string }
  | { area: "unknown"; path: string };

const enc = (s: string) => s.split("/").map(encodeURIComponent).join("/");

export function href(route: Route): string {
  switch (route.area) {
    case "overview":
      return ROOT;
    case "product":
    case "records":
      return `/${route.area}`;
    case "domain":
      return `/domain/${encodeURIComponent(route.domain)}`;
    case "capability":
      return `/domain/${encodeURIComponent(route.domain)}/${encodeURIComponent(route.capability)}`;
    case "record":
      return route.section
        ? `/record/${enc(route.id)}/${SECTION_MARK}/${encodeURIComponent(route.section)}`
        : `/record/${enc(route.id)}`;
    case "contents":
      if (route.kind === FILES_KIND && route.file)
        return `/contents/${FILES_KIND}/${enc(route.file)}`;
      return route.kind ? `/contents/${encodeURIComponent(route.kind)}` : `/contents`;
    case "glossary":
      return route.term ? `/glossary/${encodeURIComponent(route.term)}` : `/glossary`;
    case "settings":
      return route.section ? `/settings/${encodeURIComponent(route.section)}` : `/settings`;
    case "plugin":
      return `/p/${encodeURIComponent(route.plugin)}${route.rest ? `/${enc(route.rest)}` : ""}`;
    case "ask":
      return route.session ? `/ask/${encodeURIComponent(route.session)}` : `/ask`;
    case "unknown":
      return route.path;
  }
}

/** Where the reader keeps its address. `path` is the browser's path, as
 * `facet ui` serves it; `hash` is the fragment, for a host whose frame has
 * one fixed document, where a path of its own would not load again. */

export type Addressing = "path" | "hash";

/** The reader's current address under `mode`, without rewriting it. */
export function readAddress(mode: Addressing, location: Pick<Location, "pathname" | "hash">) {
  if (mode === "path") return location.pathname;
  const path = location.hash.replace(/^#/, "");
  return path.startsWith(ROOT) ? path : ROOT;
}

/** The query parameter an inspection overlay opens a record with: the
 * `data-facet-ref` of the element it inspected. */
export const INSPECT_PARAM = "facet-inspect";

// @facet: workspace/hosting/inspect-overlay
// @facet-role: related
/** The scenarios of record `id` an inspected element names in `search`
 * (`?facet-inspect=[registry:]feature#scenario,…`); none for another record or
 * a reference to the whole feature. */
export function inspectedScenarios(id: string, search: string): string[] {
  const ref = new URLSearchParams(search).get(INSPECT_PARAM)?.trim() ?? "";
  const hash = ref.indexOf("#");
  if (hash < 0) return [];
  const colon = ref.indexOf(":");
  const feature = ref.slice(colon >= 0 && colon < hash ? colon + 1 : 0, hash);
  if (feature !== id) return [];
  return ref
    .slice(hash + 1)
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
}

/** The URL to put into the browser's history for `path` under `mode`. */
export function addressUrl(
  mode: Addressing,
  path: string,
  location: Pick<Location, "pathname" | "search">,
) {
  return mode === "path"
    ? workspaceAddress(path, workspaceID(location.search))
    : `${location.pathname}${location.search}#${path}`;
}

// @facet: workspace/navigation/places
// @facet-role: primary
export function parse(pathname: string): Route {
  if (!pathname.startsWith(ROOT)) return { area: "unknown", path: pathname };
  const parts = pathname
    .split("/")
    .filter(Boolean)
    .map((p) => {
      try {
        return decodeURIComponent(p);
      } catch {
        return p;
      }
    });
  const [head, ...rest] = parts;
  switch (head) {
    case undefined:
      return { area: "overview" };
    case "product":
      return { area: "product" };
    case "records":
      return { area: "records" };
    case "domain":
      if (rest.length === 1) return { area: "domain", domain: rest[0] };
      if (rest.length === 2) return { area: "capability", domain: rest[0], capability: rest[1] };
      break;
    case "record": {
      // A record id has several segments; a section follows its own mark.
      const mark = rest.indexOf(SECTION_MARK);
      if (mark > 0 && mark === rest.length - 2)
        return { area: "record", id: rest.slice(0, mark).join("/"), section: rest[mark + 1] };
      if (rest.length && mark < 0) return { area: "record", id: rest.join("/") };
      break;
    }
    case "contents":
      // A file's place sits under the files kind; its path keeps its own slashes.
      if (rest[0] === FILES_KIND && rest.length > 1)
        return { area: "contents", kind: FILES_KIND, file: rest.slice(1).join("/") };
      return rest[0] ? { area: "contents", kind: rest[0] } : { area: "contents" };
    case "glossary":
      return rest[0] ? { area: "glossary", term: rest[0] } : { area: "glossary" };
    case "settings":
      return rest[0]
        ? { area: "settings", section: rest[0] === "forge" ? "git-provider" : rest[0] }
        : { area: "settings" };
    case "p":
      if (rest[0]) return { area: "plugin", plugin: rest[0], rest: rest.slice(1).join("/") };
      break;
    case "ask":
      return rest[0] ? { area: "ask", session: rest[0] } : { area: "ask" };
  }
  return { area: "unknown", path: pathname };
}

/**
 * A workspace switch without an explicit destination keeps the current area.
 * Drop object IDs from the old workspace and land on their owning lists.
 */
export function workspaceSwitchPath(pathname: string): string {
  const route = parse(pathname);
  switch (route.area) {
    case "overview":
    case "product":
    case "records":
      return href(route);
    case "settings":
      return href(route.section?.startsWith("plugin-") ? { area: "settings" } : route);
    case "record":
      return href({ area: "records" });
    case "domain":
    case "capability":
      return href({ area: "product" });
    case "contents":
      return href({ area: "contents", kind: route.kind });
    case "glossary":
      return href({ area: "glossary" });
    case "ask":
      return href({ area: "ask" });
    case "plugin":
    case "unknown":
      return ROOT;
  }
}

/** The key of the area bar entry a route belongs to. */
export function navKey(route: Route): string {
  switch (route.area) {
    case "domain":
    case "capability":
      return "product";
    case "record":
      return "records";
    case "plugin":
      return route.plugin;
    default:
      return route.area;
  }
}
