// Keep large snapshots outside the credential and reader session quota.
// The browser discards the decryption key when the extension session ends.
export function sessionCacheStore(session, stores = globalThis.caches) {
  const name = "facet-verified-blobs-v2";
  const keyName = "facet-cache-session-key";
  const address = "https://facet.invalid/verified-blobs";
  let initialized;
  async function open() {
    const cache = await stores.open(name);
    let raw = (await session.get(keyName))[keyName];
    if (!raw) {
      await cache.delete(address);
      raw = Array.from(crypto.getRandomValues(new Uint8Array(32)));
      await session.set({ [keyName]: raw });
    }
    const key = await crypto.subtle.importKey(
      "raw",
      Uint8Array.from(raw),
      "AES-GCM",
      false,
      ["encrypt", "decrypt"],
    );
    return { cache, key };
  }
  const ready = () =>
    (initialized ||= open().catch((error) => {
      initialized = undefined;
      throw error;
    }));
  return {
    async get() {
      const { cache, key } = await ready();
      const response = await cache.match(address);
      if (!response) return {};
      const bytes = new Uint8Array(await response.arrayBuffer());
      const plain = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: bytes.slice(0, 12) },
        key,
        bytes.subarray(12),
      );
      return JSON.parse(new TextDecoder().decode(plain));
    },
    async set(value) {
      const { cache, key } = await ready();
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const data = new TextEncoder().encode(JSON.stringify(value));
      const encrypted = await crypto.subtle.encrypt(
        { name: "AES-GCM", iv },
        key,
        data,
      );
      await cache.put(address, new Response(new Blob([iv, encrypted])));
    },
    async remove() {
      const { cache } = await ready();
      await cache.delete(address);
    },
  };
}
