import { CHROMIUM_PUBLIC_KEY } from "./chromium-key.mjs";
import { label } from "./labels.mjs";
// Manifest text the browser shows in its own language. The build writes one
// _locales/<language>/messages.json per catalogue language from these labels.
const MANIFEST_LABELS = {
  extensionDescription: "ui.browser-extension.manifest-opens-facet-atlas-github-gitlab-repository",
  actionTitle: "ui.browser-extension.manifest-facet-inspect",
  commandToggle: "ui.browser-extension.manifest-turn-overlay-pin-panel-under-pointer",
  commandPaint: "ui.browser-extension.manifest-paint-page-test-state",
};
export const MANIFEST_LANGUAGES = ["en", "de"];
export function manifestMessages(language) {
  return Object.fromEntries(
    Object.entries(MANIFEST_LABELS).map(([name, key]) => [
      name,
      { message: label(key, {}, language) },
    ]),
  );
}
export function manifestFor(browser = "chromium") {
  return {
    manifest_version: 3,
    ...(browser === "chromium"
      ? { key: CHROMIUM_PUBLIC_KEY, minimum_chrome_version: "120" }
      : {}),
    name: "FACET Atlas",
    description: "__MSG_extensionDescription__",
    default_locale: "en",
    homepage_url: "https://facet-framework.com",
    version: "0.0.17",
    permissions: [
      "storage",
      "alarms",
      "scripting",
      "identity",
      // The toolbar and the overlay's shortcuts reach the active tab only.
      "activeTab",
      // Chromium's background has no Worker; the overlay scans offscreen.
      ...(browser === "chromium" ? ["offscreen"] : []),
    ],
    // Granted one origin at a time: GitLab instances and paired pages.
    optional_host_permissions: [
      "https://*/*",
      "http://127.0.0.1/*",
      "http://localhost/*",
    ],
    host_permissions: [
      "https://gitlab.com/*",
      "https://api.github.com/*",
      "https://github.com/login/*",
      "https://raw.githubusercontent.com/*",
      "https://codeload.github.com/*",
    ],
    action: { default_title: "__MSG_actionTitle__", default_popup: "popup.html" },
    commands: {
      "toggle-overlay": {
        suggested_key: { default: "Alt+Shift+F" },
        description: "__MSG_commandToggle__",
      },
      "paint-page": {
        suggested_key: { default: "Alt+Shift+P" },
        description: "__MSG_commandPaint__",
      },
    },
    options_ui: { page: "account.html", open_in_tab: true },
    content_security_policy: {
      extension_pages: `script-src 'self' 'wasm-unsafe-eval'; object-src 'none'; base-uri 'none'; form-action 'none';`,
    },
    ...(browser === "firefox"
      ? {
          browser_specific_settings: {
            gecko: {
              id: "atlas-browser@facet-framework.dev",
              strict_min_version: "128.0",
            },
          },
        }
      : {}),
    background:
      browser === "firefox"
        ? { scripts: ["background.js"] }
        : { service_worker: "background.js" },
    content_scripts: [
      {
        matches: ["https://github.com/*", "https://gitlab.com/*"],
        js: ["content.js"],
      },
    ],
    web_accessible_resources: [
      {
        resources: ["reader.html", "reader.js", "reader.css"],
        matches: ["https://*/*"],
        // Chromium otherwise serves these under the fixed extension id, so any
        // site could probe for the extension. The dynamic id changes per
        // browser session; Firefox already uses a per-install random host.
        ...(browser === "chromium" ? { use_dynamic_url: true } : {}),
      },
      // The pinned overlay panel and the reader layer, framed into a paired
      // page. The layer frames reader.html itself, as the extension.
      {
        resources: ["panel.html", "panel.js", "panel.css", "layer.html", "layer.js", "layer.css"],
        matches: ["https://*/*", "http://127.0.0.1/*", "http://localhost/*"],
        ...(browser === "chromium" ? { use_dynamic_url: true } : {}),
      },
    ],
  };
}
