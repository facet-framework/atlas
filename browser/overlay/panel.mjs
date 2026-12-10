// The pinned panel. It runs in an extension frame inside the page, so the
// page's CSS and scripts cannot reach it; it talks to its content script only
// through the background, never through the page.
// @facet: workspace/hosting/inspect-overlay
// @facet-role: related
import { extension } from "../extension/extension-api.mjs";
import { label } from "../extension/labels.mjs";
import { keepAlive, onKeyRelease } from "./frame.mjs";
import { esc, fitActions, popoverHTML } from "./render.mjs";

const token = location.hash.slice(1);
const port = extension.runtime.connect({ name: "facet-overlay-panel" });
const root = document.querySelector(".fx-theme");
let payload;

function measure() {
  const pop = root.querySelector(".fx-pop");
  if (!pop) return;
  const parts = [...pop.children];
  const height = parts.reduce(
    (sum, part) =>
      sum +
      (part.classList.contains("fx-pop__scroll")
        ? part.scrollHeight
        : part.offsetHeight),
    0,
  );
  port.postMessage({ kind: "panel-size", token, height: Math.ceil(height) });
}

function render() {
  const { info, links, facts, theme, language } = payload;
  document.documentElement.lang = language;
  root.dataset.theme = theme;
  root.innerHTML = `<div class="fx-pop" data-pinned data-frame role="dialog" tabindex="-1" aria-label="FACET: ${esc(info.feature.id)}">${popoverHTML(info, { pinned: true, language, links, facts })}</div>`;
  const pop = root.querySelector(".fx-pop");
  fitActions(pop);
  pop.focus({ preventScroll: true });
  new ResizeObserver(measure).observe(pop.querySelector(".fx-pop__scroll > *"));
  measure();
}

port.onMessage.addListener((message) => {
  if (message.kind === "panel-data" && message.token === token) {
    payload = message.payload;
    render();
  }
});
port.postMessage({ kind: "panel-hello", token });
keepAlive(port, token);
addEventListener("resize", () => fitActions(root.querySelector(".fx-pop")));

root.addEventListener("click", async (event) => {
  const t = event.target.closest("button, a");
  if (!t || !payload) return;
  if (t.hasAttribute("data-unpin"))
    port.postMessage({ kind: "panel-unpin", token });
  else if (t.hasAttribute("data-scn")) {
    const open = t.closest(".fx-scn").toggleAttribute("data-open");
    t.setAttribute("aria-expanded", String(open));
    measure();
  } else if (t.hasAttribute("data-reader"))
    port.postMessage({ kind: "open-atlas", token });
  else if (t.hasAttribute("data-section"))
    port.postMessage({ kind: "open-atlas", token, section: t.dataset.section });
  else if (t.hasAttribute("data-copy")) {
    const url = payload.links.atlas;
    let copied = false;
    try {
      await navigator.clipboard.writeText(url);
      copied = true;
    } catch {
      /* The toast then shows the link itself. */
    }
    port.postMessage({
      kind: "toast",
      token,
      text: copied
        ? label("ui.browser-overlay.panel-link-copied", {}, payload.language)
        : url,
    });
  }
});

onKeyRelease(
  globalThis,
  (event) =>
    event.key === "Escape" || (event.altKey && event.shiftKey && event.code === "KeyF")
      ? "panel-unpin"
      : event.altKey && event.shiftKey && event.code === "KeyP"
        ? "panel-paint"
        : null,
  (kind) => port.postMessage({ kind, token }),
);
