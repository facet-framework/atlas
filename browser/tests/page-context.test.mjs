import test from "node:test";
import assert from "node:assert/strict";
import { context } from "../extension/hosts/routes.mjs";
import { githubRepositoryPage } from "../extension/hosts/github/page-context.mjs";
const doc = ({ repo, nav = false } = {}) => ({
  querySelector(selector) {
    return selector.startsWith("meta")
      ? repo
        ? { content: repo }
        : null
      : nav
        ? {}
        : null;
  },
});
test("GitHub organization, enterprise and account settings are never repositories, including hash deep links", () => {
  for (const path of [
    "/organizations/facet-framework/settings/compliance",
    "/orgs/facet-framework/people",
    "/enterprises/company/settings",
    "/settings/profile",
    "/notifications/subscriptions",
    "/copilot/agents",
  ]) {
    for (const hash of ["", "#facet-atlas", "#facet-atlas/records"])
      assert.equal(
        context("https://github.com" + path + hash),
        null,
        path + hash,
      );
  }
  assert.equal(
    context("https://github.com/%6Frganizations/facet-framework#facet-atlas"),
    null,
  );
});
test("Real repository pages retain Atlas entry and hash links", () => {
  const url = "https://github.com/facet-framework/core#facet-atlas/records";
  assert.equal(context(url).repo, "facet-framework/core");
  assert.equal(
    githubRepositoryPage(
      doc({ repo: "facet-framework/core" }),
      url,
      "facet-framework/core",
    ),
    true,
  );
  assert.equal(
    githubRepositoryPage(doc({ nav: true }), url, "facet-framework/core"),
    true,
  );
});
test("A hash alone cannot add Atlas to a non-repository page; stale repository metadata is rejected", () => {
  assert.equal(
    githubRepositoryPage(
      doc(),
      "https://github.com/example/landing#facet-atlas",
      "example/landing",
    ),
    false,
  );
  assert.equal(
    githubRepositoryPage(
      doc({ repo: "old/repo", nav: true }),
      "https://github.com/new/repo#facet-atlas",
      "new/repo",
    ),
    false,
  );
});
test("Explicit repository /atlas/ paths still work on host 404 pages", () => {
  const url =
    "https://github.com/facet-framework/core/atlas/record/registry/layout/glossary-tools";
  assert.equal(context(url).route, "/record/registry/layout/glossary-tools");
  assert.equal(githubRepositoryPage(doc(), url, "facet-framework/core"), true);
});
