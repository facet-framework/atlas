// @facet: workspace/hosting/browser-extension
// @facet-role: related
import { label } from "../../labels.mjs";
export async function githubAccess(target, auth, fetcher = fetch) {
  if (target.provider !== "github") return { allowed: true, mode: "public" };
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(target.repo))
    throw new Error("Invalid GitHub repository");
  const url = `https://api.github.com/repos/${target.repo}`;
  let response;
  try {
    response = await fetcher(url, {
      credentials: "omit",
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    throw new Error(label("ui.browser-extension-hosts-github.github-access-github-access-could-not-checked"));
  }
  if (response.ok) return { allowed: true, mode: "public" };
  if (response.status !== 404)
    throw new Error(
      label("ui.browser-extension-hosts-github.github-access-github-access-check-http-status", { status: response.status }),
    );
  const status = await auth.status();
  if (status.connected && (await auth.hasApproval(target.repo))) {
    const authorized = await auth.repositoryFetcher(target.repo)(url);
    // Only the status counts; the body is not read.
    await authorized.body?.cancel().catch(() => {});
    if (authorized.ok) return { allowed: true, mode: "authenticated" };
    if (![403, 404].includes(authorized.status))
      throw new Error(`GitHub access check: HTTP ${authorized.status}`);
  }
  // GitHub deliberately uses 404 for both missing and inaccessible repositories.
  if (!status.connected) return { allowed: false, installation: "sign-in" };
  try {
    const installed = await auth.installationFor(target.repo.split("/")[0]);
    return { allowed: false, installation: installed ? "installed" : "not-visible" };
  } catch {
    return { allowed: false, installation: "unavailable" };
  }
}
