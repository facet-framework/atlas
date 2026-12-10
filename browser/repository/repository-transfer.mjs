// Chunked, one-shot snapshot delivery. Neither the page nor the scanner
// can choose a URL, headers, repository or credentials for this operation.
import { label } from "../extension/labels.mjs";
import { MIB, SNAPSHOT_TEXT_LIMIT } from "./limits.mjs";
const CHUNK = 256 * 1024;
/**
 * The snapshot as the text handed to the reader. A snapshot past the
 * transfer limit, or too long for one string, names the setting that
 * shrinks it.
 */
export function snapshotText(input, limit = SNAPSHOT_TEXT_LIMIT) {
  let text;
  try {
    text = JSON.stringify(input);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
  }
  if (text === undefined || text.length > limit)
    throw new Error(
      label("ui.browser-repository.repository-transfer-snapshot-exceeds-transfer-limit-limit", {
        limit: Math.round(limit / MIB),
      }),
    );
  return text;
}
export function repositoryTransfers(load, authorize, markPrivate, report) {
  const loads = new Map();
  function clear(session) {
    const old = loads.get(session);
    old?.controller.abort(new Error("Snapshot cancelled"));
    clearTimeout(old?.timer);
    loads.delete(session);
  }
  async function read(message, sender) {
    const state = await authorize(message.session, sender);
    const offset = message.offset;
    if (!Number.isInteger(offset) || offset < 0)
      throw new Error("Invalid snapshot offset");
    let entry = loads.get(message.session);
    if (!entry) {
      if (offset !== 0)
        throw new Error("Snapshot expired; reload the repository page");
      entry = { next: 0, controller: new AbortController() };
      loads.set(message.session, entry);
      entry.promise = (async () => {
        const input = await load(
          state.target,
          (done, total) => report(state.runtime, message.session, done, total),
          () => markPrivate(message.session),
          entry.controller.signal,
        );
        await authorize(message.session, sender);
        if (loads.get(message.session) !== entry)
          throw new Error("Snapshot cancelled");
        return snapshotText(input);
      })();
    }
    try {
      const text = await entry.promise;
      if (loads.get(message.session) !== entry)
        throw new Error("Snapshot cancelled");
      if (offset !== entry.next) throw new Error("Unexpected snapshot offset");
      const chunk = text.slice(offset, offset + CHUNK);
      entry.next += chunk.length;
      const done = entry.next === text.length;
      if (done) clear(message.session);
      else {
        clearTimeout(entry.timer);
        entry.timer = setTimeout(() => clear(message.session), 60000);
        entry.timer.unref?.();
      }
      return { chunk, next: entry.next, done };
    } catch (error) {
      clear(message.session);
      throw error;
    }
  }
  return { read, clear };
}
