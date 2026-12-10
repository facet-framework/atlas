import { gitlabOrigin } from "../gitlab-origin.mjs";
import { safePath } from "../routes.mjs";
import { fetchRead } from "../../../repository/network.mjs";
export async function gitlabAccess(target, auth, fetcher = fetch) {
  const origin = gitlabOrigin(target.origin || "https://gitlab.com");
  safePath(target.repo);
  const url = `${origin}/api/v4/projects/${encodeURIComponent(target.repo)}`;
  const response = await fetchRead(fetcher, url, {
    credentials: "omit",
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(15000),
  });
  await response.body?.cancel().catch(() => {});
  if (response.ok) return { allowed: true, mode: "public" };
  if (![401, 403, 404].includes(response.status))
    throw new Error(`GitLab access check: HTTP ${response.status}`);
  if (
    auth &&
    (await auth.status()).connected &&
    (await auth.hasApproval(target.repo))
  ) {
    const authorized = await auth.repositoryFetcher(target.repo)(url);
    await authorized.body?.cancel().catch(() => {});
    if (authorized.ok) return { allowed: true, mode: "authenticated" };
    if (![401, 403, 404].includes(authorized.status))
      throw new Error(`GitLab access check: HTTP ${authorized.status}`);
  }
  return { allowed: false };
}
