import { label } from "./labels.mjs";
// Never fall back to disk-backed local or sync storage for private data.
export async function trustedSession(storage) {
  if (!storage?.session)
    throw new Error(label("ui.browser-extension.session-storage-browser-does-not-support-secure-session"));
  await storage.session.setAccessLevel?.({ accessLevel: "TRUSTED_CONTEXTS" });
  return storage.session;
}
