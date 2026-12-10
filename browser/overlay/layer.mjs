// "Open in Atlas": the extension's reader over the page, opened at the record
// of the inspected element with its scenarios marked. A bar above it names
// the repository, ref and commit and leads back to the page.
// @facet: workspace/hosting/inspect-overlay
// @facet-role: related
import { extension } from "../extension/extension-api.mjs";
import { label } from "../extension/labels.mjs";
import { keepAlive, onKeyRelease } from "./frame.mjs";
import { esc, icon, mark, short } from "./render.mjs";

const token = location.hash.slice(1);
const port = extension.runtime.connect({ name: "facet-overlay-layer" });
const root = document.querySelector(".fx-reader");

const close = () => port.postMessage({ kind: "layer-close", token });

port.onMessage.addListener((message) => {
  if (message.kind !== "layer-data" || message.token !== token) return;
  const { reader, repo, ref, commit, theme, language } = message.payload;
  const t = (key) => label(key, {}, language);
  document.documentElement.lang = language;
  root.dataset.theme = theme;
  const source = [repo, ref || t("ui.browser-overlay.layer-default-branch"), short(commit) || "—"]
    .filter(Boolean)
    .join(" · ");
  root.innerHTML = `<div class="fx-reader__bar"><button type="button" class="t-btn t-btn--small" data-close-reader>${icon("back", 14)}${esc(t("ui.browser-overlay.layer-back-page"))}<kbd class="t-kbd">Esc</kbd></button><span class="src">${mark(16)}<b>Atlas</b><span class="fx-reader__where">${esc(source)}</span></span></div><iframe class="fx-reader__frame" title="${esc(t("ui.browser-overlay.layer-atlas-record"))}"></iframe>`;
  root.querySelector("iframe").src = reader;
  root.querySelector("[data-close-reader]").addEventListener("click", close);
  root.querySelector("[data-close-reader]").focus();
});
port.postMessage({ kind: "layer-hello", token });
keepAlive(port, token);

onKeyRelease(globalThis, (event) => event.key === "Escape" && "close", close);
