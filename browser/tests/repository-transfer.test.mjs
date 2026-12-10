import test from "node:test";
import assert from "node:assert/strict";
import { repositoryTransfers } from "../repository/repository-transfer.mjs";
test("Snapshot transfers are chunked, bound to the authorized target and reject reordered reads", async () => {
  const payload = { files: { "source.txt": "x".repeat(600000) } };
  const transfers = repositoryTransfers(
    async (target) => {
      assert.equal(target.repo, "org/allowed");
      return payload;
    },
    async (session, sender) => {
      if (session !== "s" || sender !== "runtime") throw new Error("denied");
      return { target: { repo: "org/allowed" }, runtime: 1 };
    },
    async () => {},
    () => {},
  );
  await assert.rejects(
    transfers.read({ session: "s", offset: 0 }, "other"),
    /denied/,
  );
  let offset = 0,
    text = "";
  while (true) {
    const r = await transfers.read(
      { session: "s", offset, target: { repo: "org/secret" } },
      "runtime",
    );
    assert.ok(r.chunk.length <= 256 * 1024);
    text += r.chunk;
    offset = r.next;
    if (r.done) break;
  }
  assert.deepEqual(JSON.parse(text), payload);
  await assert.rejects(
    transfers.read({ session: "s", offset: 10 }, "runtime"),
    /expired/,
  );
});
test("Clearing a transfer discards a late private snapshot", async () => {
  let release;
  const transfers = repositoryTransfers(
    () => new Promise((r) => (release = r)),
    async () => ({ target: {}, runtime: 1 }),
    async () => {},
    () => {},
  );
  const read = transfers.read({ session: "s", offset: 0 }, {});
  await new Promise((r) => setImmediate(r));
  transfers.clear("s");
  release({ files: { secret: "private" } });
  await assert.rejects(read, /cancelled/);
});
