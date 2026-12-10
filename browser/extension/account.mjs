// @facet: workspace/hosting/browser-extension
// @facet-role: related
import { installGitlabAccount } from "./gitlab-account.mjs";
import { extension } from "./extension-api.mjs";
import { label, labelLanguage } from "./labels.mjs";
// Static page text: each element names its label with data-label,
// data-label-aria or data-label-placeholder; data-count selects a plural form.
const PAGE_LABELS = {
  title: "ui.browser-extension.account-facet-atlas-settings",
  close: "ui.browser-extension.account-close",
  settings: "ui.browser-extension.account-settings",
  githubAccount: "ui.browser-extension.account-github-account",
  gitlabInstances: "ui.browser-extension.account-gitlab-instances",
  signInAndLoading: "ui.browser-extension.account-sign-loading",
  fileCache: "ui.browser-extension.account-file-cache",
  checkingConnection: "ui.browser-extension.account-checking-connection",
  connectWithGithub: "ui.browser-extension.account-connect-github",
  enterCode: "ui.browser-extension.account-enter-code-github",
  copyCode: "ui.browser-extension.account-copy-code",
  appPublisher: "ui.browser-extension.account-app-facet-atlas-publisher-facet-framework",
  repositoryAccess: "ui.browser-extension.account-repository-access",
  grantsPerSession: "ui.browser-extension.account-grants-apply-browser-session",
  manageGithubApp: "ui.browser-extension.account-manage-github-app",
  grantAllRepositories: "ui.browser-extension.account-grant-all-available-repositories",
  searchRepositories: "ui.browser-extension.account-search-repositories",
  organizationOrRepository: "ui.browser-extension.account-organization-repository",
  refresh: "ui.browser-extension.account-refresh",
  showMore: "ui.browser-extension.account-show-more",
  revokeAtGithub: "ui.browser-extension.account-revoke-permission-github",
  keepSignIn: "ui.browser-extension.account-keep-sign-locally",
  minutes: "ui.browser-extension.account-count-minutes",
  hours: "ui.browser-extension.account-count-hours",
  retentionLimit: "ui.browser-extension.account-most-until-sign-expires-github-gitlab",
  retentionChange: "ui.browser-extension.account-shorter-duration-applies-immediately-longer-one",
  maxFiles: "ui.browser-extension.account-maximum-files-per-snapshot",
  maxFilesNote: "ui.browser-extension.account-100-100-000-files-default-5",
  maxDownload: "ui.browser-extension.account-download-limit-per-snapshot-mib",
  maxDownloadNote: "ui.browser-extension.account-16-256-mib-default-64-mib",
  saveSettings: "ui.browser-extension.account-save-settings",
  cachedFiles: "ui.browser-extension.account-cached-files",
  checkingCache: "ui.browser-extension.account-checking-cache",
  clearCache: "ui.browser-extension.account-clear-cache",
};
function labelPage() {
  document.documentElement.lang = labelLanguage();
  document.title = label(PAGE_LABELS.title);
  for (const element of document.querySelectorAll("[data-label]")) {
    const count = element.dataset.count;
    element.textContent = label(
      PAGE_LABELS[element.dataset.label],
      count === undefined ? {} : { count: Number(count) },
    );
  }
  for (const element of document.querySelectorAll("[data-label-aria]"))
    element.setAttribute("aria-label", label(PAGE_LABELS[element.dataset.labelAria]));
  for (const element of document.querySelectorAll("[data-label-placeholder]"))
    element.placeholder = label(PAGE_LABELS[element.dataset.labelPlaceholder]);
}
labelPage();
document.querySelector("#version").textContent =
  `FACET Atlas · ${extension.runtime.getManifest().version}`;
const $ = (id) => document.getElementById(id);
const requestedRepo = new URLSearchParams(location.search).get("repo")?.toLowerCase();
let copiedCode;
let timer,
  state,
  repos = [],
  limit = 20,
  loading = false,
  revision = 0;
async function send(action, extra = {}) {
  const result = await extension.runtime.sendMessage({
    kind: "facet-account",
    action,
    ...extra,
  });
  if (result?.error) throw new Error(result.error);
  return result;
}
async function perform(action, button, busyText) {
  const old = button?.textContent;
  $("error").hidden = true;
  if (button) {
    button.disabled = true;
    if (busyText) button.textContent = busyText;
  }
  try {
    await action();
  } catch (error) {
    $("error").textContent = error.message;
    $("error").hidden = false;
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = old;
    }
  }
}
function render() {
  if (requestedRepo && state?.connected) {
    const granted = state.approved.includes(requestedRepo);
    const available = repos.some(repo => repo.toLowerCase() === requestedRepo);
    $("close").disabled = loading;
    $("close").textContent = label(
      available && !granted
        ? "ui.browser-extension.account-grant-return-repository"
        : "ui.browser-extension.account-back-repository",
    );
    $("requested").hidden = false;
    $("requested-open").hidden = !granted && !available;
    $("requested-open").textContent = label(
      granted ? "ui.browser-extension.account-open-atlas" : "ui.browser-extension.account-grant-repository-open-atlas",
    );
    $("requested-status").textContent = label(
      loading
        ? "ui.browser-extension.account-checking-access-repo"
        : granted
          ? "ui.browser-extension.account-repo-granted"
          : available
            ? "ui.browser-extension.account-grant-repo-session"
            : "ui.browser-extension.account-repo-not-available-account-check-repository",
      { repo: requestedRepo },
    );
  }
  const query = $("search").value.trim().toLowerCase();
  const matches = repos.filter((repo) => repo.toLowerCase().includes(query));
  $("repositories").replaceChildren();
  $("empty").hidden = loading || matches.length > 0;
  $("empty").textContent = label(
    repos.length
      ? "ui.browser-extension.account-no-matching-repositories"
      : "ui.browser-extension.account-no-repositories-available-check-repository-access",
  );
  $("approve-all").disabled = loading || repos.length === 0;
  $("more").hidden = matches.length <= limit || loading;
  $("list-status").textContent = loading
    ? label("ui.browser-extension.account-loading-repositories")
    : label("ui.browser-extension.account-count-repositories-granted-granted", {
        count: matches.length,
        granted: state?.approved?.length || 0,
      });
  for (const repo of matches.slice(0, limit)) {
    const item = document.createElement("li"),
      name = document.createElement("span"),
      button = document.createElement("button");
    name.textContent = repo;
    const granted = state?.approved.includes(repo.toLowerCase());
    item.className = "Box-row";
    button.className = granted ? "btn btn-sm btn-danger" : "btn btn-sm";
    button.textContent = label(granted ? "ui.browser-extension.account-revoke" : "ui.browser-extension.account-grant");
    button.addEventListener("click", () =>
      perform(
        async () => {
          show(await send(granted ? "revoke" : "approve", { repo }));
          render();
        },
        button,
        label(granted ? "ui.browser-extension.account-revoking" : "ui.browser-extension.account-granting"),
      ),
    );
    item.append(name, button);
    $("repositories").append(item);
  }
}
function show(value) {
  state = value;
  $("connect").disabled = false;
  $("connect").hidden = value.connected || !!value.pending;
  $("disconnect").hidden = !value.connected && !value.pending;
  $("disconnect").textContent = label(
    value.pending ? "ui.browser-extension.account-cancel-sign" : "ui.browser-extension.account-disconnect",
  );
  $("device").hidden = !value.pending;
  $("access").hidden = !value.connected;
  $("revoke").hidden = !value.clientId;
  if (value.clientId)
    $("revoke").href =
      "https://github.com/settings/connections/applications/" +
      encodeURIComponent(value.clientId);
  $("status").textContent = value.connected
    ? label("ui.browser-extension.account-connected-login-until-until", {
        login: value.login,
        until: new Date(value.expiresAt).toLocaleTimeString(labelLanguage()),
      })
    : label(
        value.pending ? "ui.browser-extension.account-waiting-confirmation-github" : "ui.browser-extension.account-not-connected",
      );
  if (copiedCode !== value.pending?.code) copiedCode = undefined;
  $("open-github").textContent = label(
    copiedCode ? "ui.browser-extension.account-open-github-now" : "ui.browser-extension.account-open-github",
  );
  $("code").textContent = value.pending?.code || "";
  clearTimeout(timer);
  if (value.pending)
    timer = setTimeout(
      () =>
        perform(async () => {
          try {
            const next = await send("poll");
            show(next);
            if (next.connected) await repositories();
          } catch (error) {
            show(await send("status"));
            throw error;
          }
        }),
      Math.max(5, value.pending.interval) * 1000,
    );
}
async function repositories() {
  if (loading) return;
  const ticket = revision;
  loading = true;
  $("refresh").disabled = true;
  $("access").setAttribute("aria-busy", "true");
  render();
  try {
    const data = await send("repositories");
    if (ticket === revision) {
      repos = data.repositories;
      limit = 20;
    }
  } finally {
    loading = false;
    $("refresh").disabled = false;
    $("access").setAttribute("aria-busy", "false");
    render();
  }
}
$("connect").addEventListener("click", () =>
  perform(
    async () => show(await send("begin")),
    $("connect"),
    label("ui.browser-extension.account-starting-sign"),
  ),
);
$("disconnect").addEventListener("click", () =>
  perform(
    async () => {
      revision++;
      clearTimeout(timer);
      show(await send("disconnect"));
      repos = [];
      render();
    },
    $("disconnect"),
    label("ui.browser-extension.account-disconnecting"),
  ),
);
$("refresh").addEventListener("click", () => perform(repositories));
$("search").addEventListener("input", () => {
  limit = 20;
  render();
});
$("more").addEventListener("click", () => {
  limit += 20;
  render();
});
async function returnToRepository() {
  if (requestedRepo && state?.connected && !state.approved.includes(requestedRepo) &&
      repos.some(repo => repo.toLowerCase() === requestedRepo)) {
    show(await send("approve", {repo: requestedRepo}));
  }
  const tab = await extension.tabs.getCurrent();
  if (tab.openerTabId != null) {
    try {
      await extension.tabs.update(tab.openerTabId, { active: true });
      await extension.tabs.sendMessage(tab.openerTabId, { kind: "facet-access-recheck" });
    } catch {
      // The original tab may have navigated away or closed.
    }
  }
  await extension.tabs.remove(tab.id);
}
$("close").addEventListener("click", () => perform(returnToRepository, $("close")));
$("requested-open").addEventListener("click", () => perform(async () => {
  await returnToRepository();
}, $("requested-open"), label("ui.browser-extension.account-opening-atlas")));
window.addEventListener("pagehide", () => {
  clearTimeout(timer);
});
void perform(async () => {
  const tab = await extension.tabs.getCurrent();
  if (tab?.openerTabId)
    $("close").textContent = label("ui.browser-extension.account-back-repository");
  show(await send("status"));
  if (state.connected) await repositories();
  await loadSettings();
  await cacheStatus();
});
window.addEventListener("focus", () => {
  void perform(async () => {
    show(await send("status"));
    if (state.connected) await repositories();
    render();
  });
});

function countdown() {
  const until = state?.pending?.expiresAt;
  $("countdown").textContent = until
    ? label("ui.browser-extension.account-code-valid-count-seconds", {
        count: Math.max(0, Math.ceil((until - Date.now()) / 1000)),
      })
    : "";
}
const countdownTimer = setInterval(countdown, 1000);
window.addEventListener("pagehide", () => clearInterval(countdownTimer));
$("copy-code").addEventListener("click", () =>
  perform(async () => {
    if (!state?.pending) return;
    const code = state.pending.code;
    await navigator.clipboard.writeText(code);
    if (state?.pending?.code !== code) return;
    copiedCode = code;
    $("open-github").textContent = label("ui.browser-extension.account-open-github-now");
    $("open-github").focus();
    $("countdown").textContent = label("ui.browser-extension.account-code-copied");
  }, $("copy-code")),
);
$("approve-all").addEventListener("click", () =>
  perform(
    async () => {
      show(await send("approve-all"));
      await repositories();
    },
    $("approve-all"),
    label("ui.browser-extension.account-granting-repositories"),
  ),
);
async function loadSettings() {
  const settings = await send("settings");
  $("max-files").value = settings.maxFiles;
  $("max-download").value = settings.maxDownloadMiB;
  $("retention").value = settings.retentionMinutes;
}
async function cacheStatus() {
  const info = await send("cache-status");
  $("cache-status").textContent = label("ui.browser-extension.account-count-files-used-max-mib-private", {
    count: info.entries,
    used: (info.bytes / 1024 / 1024).toFixed(2),
    max: (info.maxBytes / 1024 / 1024).toFixed(0),
    private: info.privateEntries,
  });
}
$("settings-form").addEventListener("submit", (event) => {
  event.preventDefault();
  void perform(
    async () => {
      await send("save-settings", {
        settings: {
          maxFiles: Number($("max-files").value),
          maxDownloadMiB: Number($("max-download").value),
          retentionMinutes: Number($("retention").value),
        },
      });
      $("settings-status").textContent = label("ui.browser-extension.account-settings-saved");
      show(await send("status"));
    },
    $("save-settings"),
    label("ui.browser-extension.account-saving"),
  );
});
$("clear-cache").addEventListener("click", () =>
  perform(
    async () => {
      await send("clear-cache");
      await cacheStatus();
    },
    $("clear-cache"),
    label("ui.browser-extension.account-clearing"),
  ),
);

installGitlabAccount(extension, send, perform);
function markSection() {
  for (const link of document.querySelectorAll(".atlas-sidebar a")) {
    if (link.hash === (location.hash || "#github"))
      link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
}
window.addEventListener("hashchange", markSection);
markSection();
