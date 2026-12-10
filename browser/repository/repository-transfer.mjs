// Chunked, one-shot snapshot delivery. Neither the page nor the scanner
// can choose a URL, headers, repository or credentials for this operation.
const CHUNK = 256 * 1024;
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
        const text = JSON.stringify(input);
        if (text.length > 96 * 1024 * 1024)
          throw new Error("Snapshot exceeds transfer limit");
        return text;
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
