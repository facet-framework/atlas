// Content-addressed, session-scoped cache of verified repository bytes.
import { boundedBytes } from "./bounded-bytes.mjs";
const KEY = "facet:blob-cache:v1";
const MAX_FILE = 4 * 1024 * 1024;
const enc = new TextEncoder();
const base64 = (bytes) => {
  let text = "";
  for (let i = 0; i < bytes.length; i += 8192)
    text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(text);
};
export async function blobMatches(hash, data) {
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(hash || "")) return false;
  const header = enc.encode(`blob ${data.length}\0`),
    bytes = new Uint8Array(header.length + data.length);
  bytes.set(header);
  bytes.set(data, header.length);
  const digest = await crypto.subtle.digest(
    hash.length === 40 ? "SHA-1" : "SHA-256",
    bytes,
  );
  return (
    [...new Uint8Array(digest)]
      .map((x) => x.toString(16).padStart(2, "0"))
      .join("") === hash.toLowerCase()
  );
}
export function blobCache(
  storage,
  { maxBytes = 2 * 1024 * 1024, maxEntries = 2048, now = Date.now } = {},
) {
  const entries = new Map();
  let dirty = false;
  let epoch = 0,
    queue = Promise.resolve(),
    size = 0;
  const weight = (key, entry) => key.length + entry.data.length + 256;
  function remove(key) {
    const entry = entries.get(key);
    if (entry) size -= weight(key, entry);
    entries.delete(key);
  }
  function insert(key, entry) {
    remove(key);
    entries.set(key, entry);
    size += weight(key, entry);
  }
  const ready = (async () => {
    let saved;
    try {
      saved = (await storage.get(KEY))[KEY];
    } catch {
      return;
    }
    for (const item of Array.isArray(saved?.entries) ? saved.entries : []) {
      if (!Array.isArray(item) || item.length !== 2) continue;
      const [key, entry] = item;
      if (
        typeof key === "string" &&
        typeof entry?.data === "string" &&
        typeof entry.private === "boolean" &&
        key.startsWith(entry.private ? "private:" : "public:") &&
        Number.isFinite(entry.used) &&
        ["raw", "gzip"].includes(entry.encoding) &&
        Number.isInteger(entry.size) &&
        entry.size >= 0 &&
        entry.size <= MAX_FILE
      )
        insert(key, entry);
    }
    trim();
  })();
  function trim() {
    if (entries.size <= maxEntries && size <= maxBytes) return;
    for (const [key] of [...entries].sort((a, b) => a[1].used - b[1].used)) {
      if (entries.size <= maxEntries && size <= maxBytes) break;
      remove(key);
    }
  }
  function flush(strict = false) {
    const task = queue
      .catch(() => {})
      .then(async () => {
        await ready;
        trim();
        if (!dirty && !strict) return;
        dirty = false;
        try {
          if (entries.size)
            await storage.set({ [KEY]: { entries: [...entries] } });
          else await storage.remove(KEY);
        } catch (error) {
          dirty = true;
          if (strict) throw error; /* Optional when session storage is full. */
        }
      });
    queue = task;
    return task;
  }
  function scope(repo, privateRead = false) {
    const ticket = epoch,
      prefix =
        (privateRead ? "private:" : "public:") + repo.toLowerCase() + ":";
    const valid = () => ticket === epoch;
    return {
      async has(hash) {
        await ready;
        return valid() && entries.has(prefix + hash);
      },
      async get(hash) {
        await ready;
        if (!valid()) return;
        const key = prefix + hash,
          entry = entries.get(key);
        if (!entry) return;
        try {
          let data = Uint8Array.from(atob(entry.data), (x) => x.charCodeAt(0));
          if (entry.encoding === "gzip")
            data = await boundedBytes(
              new Blob([data])
                .stream()
                .pipeThrough(new DecompressionStream("gzip")),
              MAX_FILE,
            );
          if (data.length !== entry.size || !(await blobMatches(hash, data)))
            throw new Error("Cache integrity mismatch");
          if (!valid()) return;
          entry.used = now();
          return data;
        } catch {
          if (entries.get(key) === entry) remove(key);
        }
      },
      async put(hash, data) {
        await ready;
        if (
          !valid() ||
          data.length > MAX_FILE ||
          !(await blobMatches(hash, data))
        )
          return;
        const compressed = new Uint8Array(
          await new Response(
            new Blob([data])
              .stream()
              .pipeThrough(new CompressionStream("gzip")),
          ).arrayBuffer(),
        );
        if (!valid()) return;
        const useZip = compressed.length < data.length;
        dirty = true;
        insert(prefix + hash, {
          data: base64(useZip ? compressed : data),
          encoding: useZip ? "gzip" : "raw",
          size: data.length,
          private: privateRead,
          used: now(),
        });
        trim();
      },
      flush,
    };
  }
  async function clear(privateOnly = false, scopePrefix = "") {
    epoch++;
    await ready;
    for (const [key, entry] of entries)
      if (
        !privateOnly ||
        (entry.private &&
          key.startsWith("private:" + scopePrefix.toLowerCase()))
      )
        remove(key);
    await flush(true);
  }
  return {
    scope,
    async stats() {
      await ready;
      return {
        entries: entries.size,
        bytes: size,
        maxBytes,
        privateEntries: [...entries.values()].filter((e) => e.private).length,
      };
    },
    clearPrivate: (scopePrefix) => clear(true, scopePrefix),
    clearAll: () => clear(false),
  };
}
