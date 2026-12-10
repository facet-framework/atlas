export const WORKSPACE_COMMITTED = "atlas:workspace-committed";
export type WorkspaceRecordsView = "all" | "missing-tests";

/** Keep API requests and navigation on the workspace identified by this tab. */
export function workspaceID(search = typeof window === "undefined" ? "" : window.location.search) {
  return new URLSearchParams(search).get("workspace");
}

export function workspaceAddress(path: string, id = workspaceID()) {
  if (!id) return path;
  const [address, fragment] = path.split("#", 2);
  const separator = address.includes("?") ? "&" : "?";
  return (
    address + separator + "workspace=" + encodeURIComponent(id) + (fragment ? "#" + fragment : "")
  );
}
