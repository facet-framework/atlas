// A hash requests a route inside a repository; it does not establish that the
// current GitHub page is a repository. Preserve explicit /atlas/ 404 deep links.
export function githubRepositoryPage(doc, input, repo) {
  const url = new URL(input);
  const parts = url.pathname.split("/").filter(Boolean);
  if (parts.slice(0, 2).join("/").toLowerCase() !== repo.toLowerCase())
    return false;
  const declared = doc.querySelector(
    'meta[name="octolytics-dimension-repository_nwo"]',
  )?.content;
  if (declared) return declared.toLowerCase() === repo.toLowerCase();
  if (parts[2] === "atlas") return true;
  return !!doc.querySelector('nav[aria-label="Repository"], .js-repo-nav');
}
