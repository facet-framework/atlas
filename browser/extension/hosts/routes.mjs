// These GitHub top-level routes belong to the host, not to an owner/repository.
const GITHUB_HOST_ROUTES = new Set([
  "settings",
  "orgs",
  "organizations",
  "enterprises",
  "enterprise",
  "users",
  "search",
  "marketplace",
  "account",
  "login",
  "logout",
  "sessions",
  "signup",
  "notifications",
  "dashboard",
  "codespaces",
  "copilot",
  "issues",
  "pulls",
  "discussions",
  "explore",
  "topics",
  "trending",
  "collections",
  "sponsors",
  "features",
  "solutions",
  "customer-stories",
  "pricing",
  "about",
  "contact",
  "site",
  "apps",
  "new",
]);

export function safePath(value) {
  if (
    typeof value !== "string" ||
    !value ||
    value.startsWith("/") ||
    value.includes("\\") ||
    value.includes("\0") ||
    value.split("/").some((x) => !x || x === ".." || x === ".")
  )
    throw new Error("Invalid repository path");
  return value;
}
export function context(
  input,
  gitlabProject,
  gitlabOrigins = ["https://gitlab.com"],
) {
  const url = new URL(input);
  if (
    url.protocol !== "https:" ||
    (url.origin !== "https://github.com" && !gitlabOrigins.includes(url.origin))
  )
    return null;
  const parts = url.pathname.split("/").filter(Boolean);
  let repo,
    route = null;
  if (url.hostname === "github.com") {
    if (
      parts.length < 2 ||
      GITHUB_HOST_ROUTES.has(decodeURIComponent(parts[0]).toLowerCase())
    )
      return null;
    repo = parts.slice(0, 2).join("/");
    if (parts[2] === "atlas") route = "/" + parts.slice(3).join("/");
  } else {
    // GitLab subgroups are ambiguous without the project DOM or explicit /-/ marker.
    const marker = parts.indexOf("-");
    repo =
      gitlabProject || (marker >= 2 ? parts.slice(0, marker).join("/") : null);
    if (!repo) return null;
    const pathname = decodeURIComponent(url.pathname);
    if (
      gitlabProject &&
      pathname !== "/" + repo &&
      !pathname.startsWith("/" + repo + "/")
    )
      return null;
    if (marker >= 2 && parts[marker + 1] === "atlas")
      route = "/" + parts.slice(marker + 2).join("/");
  }
  safePath(repo);
  if (url.hash === "#facet-atlas" || url.hash.startsWith("#facet-atlas/"))
    route = url.hash.slice("#facet-atlas".length) || "/";
  return {
    provider: url.hostname === "github.com" ? "github" : "gitlab",
    repo,
    ...(url.hostname !== "github.com" && url.origin !== "https://gitlab.com"
      ? { origin: url.origin }
      : {}),
    route,
    ref: url.searchParams.get("facet-ref") || "",
    ...(url.searchParams.has("facet-base")
      ? { base: url.searchParams.get("facet-base") }
      : {}),
    registry: url.searchParams.get("facet-registry") || "",
  };
}
