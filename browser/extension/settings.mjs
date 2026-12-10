// @facet: workspace/hosting/browser-extension
// @facet-role: related
import { label } from "./labels.mjs";
export const DEFAULT_MAX_FILES = 5000;
export function validateMaxFiles(value) {
  if (!Number.isInteger(value) || value < 100 || value > 100000)
    throw new Error(label("ui.browser-extension.settings-file-limit-enter-whole-number-between"));
  return value;
}
export function validateRetention(value) {
  if (![15, 60, 240, 480].includes(value))
    throw new Error(label("ui.browser-extension.settings-sign-duration-choose-15-minutes-1"));
  return value;
}
export function readerSettings(storage) {
  const key = "facet-reader-settings";
  return {
    async get() {
      const value = (await storage.get(key))[key];
      try {
        return {
          maxFiles: validateMaxFiles(value?.maxFiles),
          retentionMinutes: validateRetention(value?.retentionMinutes ?? 480),
        };
      } catch {
        return { maxFiles: DEFAULT_MAX_FILES, retentionMinutes: 480 };
      }
    },
    async set(value) {
      const settings = {
        maxFiles: validateMaxFiles(value.maxFiles),
        retentionMinutes: validateRetention(value.retentionMinutes),
      };
      await storage.set({ [key]: settings });
      return settings;
    },
  };
}
