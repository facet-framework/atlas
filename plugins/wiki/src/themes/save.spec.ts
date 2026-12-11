/**
 * Saving through the host boundary: an existing page sends only its body with
 * the digest of what was read, never its front matter, on a branch of its own;
 * the host's answers become what the reader is told.
 */

import { createHash, webcrypto } from "node:crypto";
import { TextEncoder } from "node:util";
import { editPage, editableBody, proposePage } from "../wiki/host";
import { outcomeOf } from "./WikiThemes";

type Call = { tool: string; args: Record<string, unknown> };

/** A host that answers every tool, refusing `refuse` with the given text. */
function fakeHost(
  answers: Record<string, unknown> = {},
  refuse?: [string, string],
) {
  const calls: Call[] = [];
  const call = async (tool: string, args?: unknown) => {
    calls.push({ tool, args: args as Record<string, unknown> });
    if (refuse && refuse[0] === tool)
      return { ok: false as const, error: refuse[1] };
    return { ok: true as const, result: answers[tool] ?? {} };
  };
  return { call, calls };
}

beforeAll(() => {
  if (!globalThis.crypto?.subtle)
    Object.defineProperty(globalThis, "crypto", { value: webcrypto });
  if (!globalThis.TextEncoder) Object.assign(globalThis, { TextEncoder });
});

const RAW = "---\ntitle: Start\nreviewed: 2026-11-02\n---\n\nOld body.\n";

it("sends the body and the digest of what was read, never the front matter", async () => {
  const host = fakeHost({
    "repo.branch": { branch: "wiki/edit-start" },
    "repo.commit": { sha: "abc1234def" },
    "repo.pr": { pushed: true, url: "https://example.test/pr/1" },
  });
  const result = await editPage(
    { path: "guide/start.md", raw: RAW, body: "New body.\n", title: "Start" },
    host.call,
  );
  expect(host.calls.map((c) => c.tool)).toEqual([
    "repo.branch",
    "repo.write",
    "repo.commit",
    "repo.pr",
  ]);
  const branch = String(host.calls[0].args.branch);
  expect(branch).toMatch(/^wiki\/edit-guide-start-/);
  const write = host.calls[1].args;
  expect(write).toEqual({
    branch,
    path: "guide/start.md",
    editBody: "New body.\n",
    ifMatch: createHash("sha256").update(RAW).digest("hex"),
  });
  expect(write).not.toHaveProperty("front");
  expect(outcomeOf(result)).toMatchObject({
    kind: "proposed",
    result: { sha: "abc1234def", url: "https://example.test/pr/1" },
  });
});

it("tells a page changed meanwhile apart from any other refusal", async () => {
  const stale = fakeHost({}, [
    "repo.write",
    "the page changed after it was read: the page on this branch differs",
  ]);
  const changed = await editPage(
    { path: "guide/start.md", raw: RAW, body: "x", title: "Start" },
    stale.call,
  );
  expect(outcomeOf(changed).kind).toBe("changed");
  expect(stale.calls.map((c) => c.tool)).toEqual(["repo.branch", "repo.write"]);

  const denied = fakeHost({}, ["repo.branch", "the default branch is refused"]);
  const refused = await editPage(
    { path: "guide/start.md", raw: RAW, body: "x", title: "Start" },
    denied.call,
  );
  expect(outcomeOf(refused)).toEqual({
    kind: "refused",
    message: "the default branch is refused",
  });
});

it("ends after the write when the wiki has no Git, and says so", async () => {
  const host = fakeHost({ "repo.branch": { unversioned: true } });
  const result = await editPage(
    { path: "guide/start.md", raw: RAW, body: "x", title: "Start" },
    host.call,
  );
  expect(host.calls.map((c) => c.tool)).toEqual(["repo.branch", "repo.write"]);
  expect(outcomeOf(result).kind).toBe("unversioned");
});

it("creates a page with its header fields through the same flow", async () => {
  const host = fakeHost();
  await proposePage(
    {
      branch: "wiki/new-guide-sync",
      path: "guide/sync.md",
      write: {
        front: { title: "Sync", summary: "", status: "draft", body: "Hi.\n" },
      },
      message: "docs(wiki): Sync",
      title: "docs(wiki): Sync",
      prText: "New page",
    },
    host.call,
  );
  expect(host.calls[1]).toEqual({
    tool: "repo.write",
    args: {
      branch: "wiki/new-guide-sync",
      path: "guide/sync.md",
      front: { title: "Sync", summary: "", status: "draft", body: "Hi.\n" },
    },
  });
});

it("edits only the prose after the head", () => {
  expect(editableBody({ raw: RAW, body: "\nOld body.\n" })).toBe("Old body.\n");
  expect(editableBody({ raw: "Just prose.\n", body: "Just prose.\n" })).toBe(
    "Just prose.\n",
  );
});
