// The toolbar popup: pairing of the active tab's origin with a repository,
// the on/off switch for this tab and paint mode.
// @facet: workspace/hosting/inspect-overlay
// @facet-role: related
import { extension } from "../extension/extension-api.mjs";
import { label, labelLanguage } from "../extension/labels.mjs";
import { esc, icon, mark, short } from "./render.mjs";
import { originPattern } from "./origins.mjs";

const language = labelLanguage(null, navigator.languages);
const t = (key, values) => label(key, values, language);
const root = document.querySelector(".fx-theme");
root.dataset.theme = matchMedia("(prefers-color-scheme: dark)").matches
  ? "dark"
  : "light";
document.documentElement.lang = language;
document.title = "FACET Inspect";

const [tab] = await extension.tabs.query({ active: true, currentWindow: true });
const port = extension.runtime.connect({ name: "facet-overlay-popup" });
let state,
  error = "",
  editing = false,
  saving = false,
  draft = null;

const kbd = (...keys) =>
  `<span class="fx-keys">${keys.map((k) => `<kbd class="t-kbd">${k}</kbd>`).join("")}</span>`;
const toggle = (attr, on, aria, disabled = false) =>
  `<button type="button" role="switch" class="t-switch" aria-checked="${on}" aria-label="${esc(aria)}" ${attr} ${disabled ? "disabled" : ""}><span class="t-switch__track"><span class="t-switch__thumb"></span></span></button>`;

function head() {
  return `<div class="fx-popup__head">${mark(18)}<b>FACET Inspect</b>${
    state?.pairing && !editing
      ? toggle("data-toggle-on", !!state.on, t("ui.browser-overlay.popup-inspect-tab"))
      : ""
  }</div>`;
}

/** The commit whose records the overlay shows, or the loading state. */
function commit(status) {
  const meta = status.meta;
  if (status.phase === "error")
    return `<span class="fx-error">${esc(status.message || "")}</span>`;
  if (status.phase !== "ready" || !meta)
    return state.on ? esc(t("ui.browser-overlay.popup-loading-records")) : "—";
  return meta.commit ? `${esc(short(meta.commit))}${meta.dirty ? "+" : ""}` : "—";
}

function pairedView() {
  const p = state.pairing;
  const status = state.status ?? { phase: "idle" };
  const meta = status.meta;
  const repo =
    p.provider === "local"
      ? meta?.repo || t("ui.browser-overlay.popup-local-facet-ui")
      : p.provider === "gitlab" && p.instance !== "https://gitlab.com"
        ? `${new URL(p.instance).host}/${p.repo}`
        : p.repo;
  return `
    <div class="fx-popup__sec">
      <div class="fx-pair"><span>${esc(new URL(state.origin).host)}</span>${icon("arrow", 14)}<span>${esc(repo)}</span></div>
      <dl class="fx-kv"><dt>${esc(t("ui.browser-overlay.popup-registry"))}</dt><dd>${esc(meta?.registry || p.registry || meta?.root || t("ui.browser-overlay.popup-default"))}</dd><dt>${esc(t("ui.browser-overlay.popup-ref"))}</dt><dd>${esc(p.ref || meta?.ref || t("ui.browser-overlay.popup-default-branch"))}</dd><dt>${esc(t("ui.browser-overlay.popup-commit"))}</dt><dd>${commit(status)}</dd></dl>
    </div>
    <div class="fx-popup__sec">
      <div class="fx-toggle-row">${icon("paint", 16)}<span>${esc(t("ui.browser-overlay.popup-paint-mode"))}</span>${kbd("Alt", "Shift", "P")}${toggle("data-toggle-paint", !!state.paint, t("ui.browser-overlay.popup-paint-mode"), !state.on)}</div>
      <div class="fx-toggle-row t-muted" style="font-size:12px">${icon("pin", 16)}<span>${esc(t("ui.browser-overlay.popup-pin-panel-under-pointer"))}</span>${kbd("Alt", "Shift", "F").replace('class="fx-keys"', 'class="fx-keys" style="margin-left:auto"')}</div>
    </div>
    <div class="fx-popup__sec fx-popup__foot">
      <button type="button" class="t-btn t-btn--quiet t-btn--small" data-edit>${esc(t("ui.browser-overlay.popup-change-pairing"))}</button>
      <button type="button" class="t-btn t-btn--quiet t-btn--small" data-settings>${esc(t("ui.browser-overlay.popup-settings"))}</button>
    </div>`;
}

function formView() {
  const p = draft;
  const provider = p.provider;
  const option = (value, text) =>
    `<button type="button" role="radio" class="t-segment__opt" aria-checked="${provider === value}" data-provider="${value}">${esc(text)}</button>`;
  return `<form class="fx-popup__sec fx-form" data-pair>
      <p class="fx-form__lead">${t("ui.browser-overlay.popup-pair-origin-repository-built", { origin: `<code>${esc(new URL(state.origin).host)}</code>` })}</p>
      <div class="t-segment" role="radiogroup" aria-label="${esc(t("ui.browser-overlay.popup-source"))}">${option("github", "GitHub")}${option("gitlab", "GitLab")}${state.loopback ? option("local", t("ui.browser-overlay.popup-local-facet-ui")) : ""}</div>
      ${
        provider === "local"
          ? `<p class="fx-form__hint">${esc(t("ui.browser-overlay.popup-page-facet-ui-computer-overlay-reads"))}</p>`
          : `${provider === "gitlab" ? `<label class="fx-field"><span>${esc(t("ui.browser-overlay.popup-gitlab-instance"))}</span><input name="instance" class="t-input" value="${esc(p.instance || "https://gitlab.com")}" spellcheck="false" autocomplete="off"></label>` : ""}
      <label class="fx-field"><span>${esc(t("ui.browser-overlay.popup-repository"))}</span><input name="repo" class="t-input" required placeholder="owner/name" value="${esc(p.repo || "")}" spellcheck="false" autocomplete="off"></label>
      <div class="fx-field-row"><label class="fx-field"><span>${esc(t("ui.browser-overlay.popup-registry"))}</span><input name="registry" class="t-input" placeholder="${esc(t("ui.browser-overlay.popup-default"))}" value="${esc(p.registry || "")}" spellcheck="false" autocomplete="off"></label>
      <label class="fx-field"><span>${esc(t("ui.browser-overlay.popup-ref"))}</span><input name="ref" class="t-input" placeholder="${esc(t("ui.browser-overlay.popup-default-branch"))}" value="${esc(p.ref || "")}" spellcheck="false" autocomplete="off"></label></div>`
      }
      <div class="fx-toggle-row"><span>${esc(t("ui.browser-overlay.popup-always-origin"))}</span>${toggle("data-always", !!p.always, t("ui.browser-overlay.popup-always-origin"))}</div>
      ${error ? `<p class="fx-error" role="alert">${esc(error)}</p>` : ""}
      <div class="fx-form__actions">
        ${state.pairing ? `<button type="button" class="t-btn t-btn--small t-btn--quiet" data-unpair>${esc(t("ui.browser-overlay.popup-remove-pairing"))}</button><button type="button" class="t-btn t-btn--small" data-cancel>${esc(t("ui.browser-overlay.popup-cancel"))}</button>` : ""}
        <button type="submit" class="t-btn t-btn--small t-btn--primary">${esc(t("ui.browser-overlay.popup-pair-turn"))}</button>
      </div>
    </form>`;
}

/** The settings page stays reachable from the toolbar without a pairing. */
const settingsFoot = () =>
  `<div class="fx-popup__sec fx-popup__foot"><button type="button" class="t-btn t-btn--quiet t-btn--small" data-settings>${esc(t("ui.browser-overlay.popup-settings"))}</button></div>`;

function startEditing() {
  editing = true;
  draft = {
    ...(state.pairing ?? {}),
    provider: state.pairing?.provider || (state.loopback ? "local" : "github"),
  };
}

function render() {
  if (!state) return;
  if (!state.origin) {
    root.innerHTML = `${head()}<div class="fx-popup__sec"><p class="fx-form__hint">${esc(t("ui.browser-overlay.popup-facet-inspect-works-web-pages-served"))}</p></div>${settingsFoot()}`;
    return;
  }
  if (!state.pairing && !editing) startEditing();
  const focused = root.querySelector("input:focus")?.name;
  root.innerHTML =
    head() + (editing ? formView() + (state.pairing ? "" : settingsFoot()) : pairedView());
  if (focused) root.querySelector(`input[name="${focused}"]`)?.focus();
}

port.onMessage.addListener((message) => {
  if (message.kind === "popup-state") {
    state = message;
    error = "";
    if (saving) editing = saving = false;
    render();
  } else if (message.kind === "popup-status" && message.tab === tab?.id && state) {
    state.status = message.status;
    if (!editing) render();
  } else if (message.kind === "popup-error") {
    error = message.message;
    saving = false;
    render();
  }
});
port.postMessage({ kind: "popup-hello", tab: tab?.id });

root.addEventListener("input", (event) => {
  if (draft && event.target.name) draft[event.target.name] = event.target.value;
});

root.addEventListener("click", (event) => {
  const b = event.target.closest("button");
  if (!b || !state) return;
  if (b.hasAttribute("data-toggle-on"))
    port.postMessage({ kind: "toggle", tab: tab.id, on: !state.on });
  else if (b.hasAttribute("data-toggle-paint"))
    port.postMessage({ kind: "paint", tab: tab.id, paint: !state.paint });
  else if (b.hasAttribute("data-edit")) {
    startEditing();
    render();
  } else if (b.hasAttribute("data-cancel")) {
    editing = false;
    error = "";
    render();
  } else if (b.hasAttribute("data-settings")) extension.runtime.openOptionsPage();
  else if (b.hasAttribute("data-unpair")) {
    editing = false;
    port.postMessage({ kind: "unpair", tab: tab.id });
  } else if (b.dataset.provider) {
    draft.provider = b.dataset.provider;
    render();
  } else if (b.hasAttribute("data-always")) {
    draft.always = !draft.always;
    render();
  }
});

root.addEventListener("submit", async (event) => {
  event.preventDefault();
  // The permission prompt needs the click itself, before anything else waits.
  if (draft.always) {
    const granted = await extension.permissions
      .request({ origins: [originPattern(state.origin)] })
      .catch(() => false);
    if (!granted) {
      error = t("ui.browser-overlay.popup-browser-did-not-grant-access-origin");
      render();
      return;
    }
  }
  saving = true;
  port.postMessage({ kind: "pair", tab: tab.id, pairing: draft });
});
