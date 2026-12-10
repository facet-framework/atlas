// @facet: workspace/hosting/browser-extension
// @facet-role: related
import { label } from "./labels.mjs";
import {
  DEFAULT_DOWNLOAD_MIB,
  MAX_DOWNLOAD_MIB,
  MIN_DOWNLOAD_MIB,
} from "../repository/limits.mjs";
export const DEFAULT_MAX_FILES = 5000;
export { DEFAULT_DOWNLOAD_MIB };
const DEFAULT_RETENTION = 480;
export function validateMaxFiles(value) {
  if (!Number.isInteger(value) || value < 100 || value > 100000)
    throw new Error(label("ui.browser-extension.settings-file-limit-enter-whole-number-between"));
  return value;
}
export function validateMaxDownloadMiB(value) {
  if (!Number.isInteger(value) || value < MIN_DOWNLOAD_MIB || value > MAX_DOWNLOAD_MIB)
    throw new Error(
      label("ui.browser-extension.settings-download-limit-enter-whole-number-mib", {
        min: MIN_DOWNLOAD_MIB,
        max: MAX_DOWNLOAD_MIB,
      }),
    );
  return value;
}
export function validateRetention(value) {
  if (![15, 60, 240, 480].includes(value))
    throw new Error(label("ui.browser-extension.settings-sign-duration-choose-15-minutes-1"));
  return value;
}
// A stored value that is missing or no longer valid falls back to its own
// default; the other settings keep what was saved.
function stored(validate, value, fallback) {
  try {
    return validate(value);
  } catch {
    return fallback;
  }
}
export function readerSettings(storage) {
  const key = "facet-reader-settings";
  return {
    async get() {
      const value = (await storage.get(key))[key];
      return {
        maxFiles: stored(validateMaxFiles, value?.maxFiles, DEFAULT_MAX_FILES),
        maxDownloadMiB: stored(validateMaxDownloadMiB, value?.maxDownloadMiB, DEFAULT_DOWNLOAD_MIB),
        retentionMinutes: stored(validateRetention, value?.retentionMinutes, DEFAULT_RETENTION),
      };
    },
    async set(value) {
      const settings = {
        maxFiles: validateMaxFiles(value.maxFiles),
        maxDownloadMiB: validateMaxDownloadMiB(value.maxDownloadMiB ?? DEFAULT_DOWNLOAD_MIB),
        retentionMinutes: validateRetention(value.retentionMinutes),
      };
      await storage.set({ [key]: settings });
      return settings;
    },
  };
}
