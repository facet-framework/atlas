// The overlay on a paired page. It reads the page's markup, never changes it:
// outlines and the hover popover live in one closed shadow root, the pinned
// panel in an extension frame, and the page's own events pass untouched.
// @facet: workspace/hosting/inspect-overlay
// @facet-role: primary
import { extension } from "../extension/extension-api.mjs";
import { label, labelLanguage } from "../extension/labels.mjs";
import { readLocalFacet } from "./local-read.mjs";
import { isSurfaceToken, resolveRef } from "./model.mjs";
import { fitActions, legendHTML, popoverHTML } from "./render.mjs";
import css from "./overlay.css";

const REF = "data-facet-ref";
const INTERACTIVE =
  'button, a[href], input, select, textarea, summary, [role="button"], [role="switch"], [role="radio"], [role="tab"], [role="menuitem"], [tabindex="0"]';
/** The nearest element on an event path that carries a reference. */
export function referencedOn(path, host) {
  if (host && path.includes(host)) return undefined;
  for (const node of path)
    if (node?.nodeType === 1 && node.hasAttribute(REF)) return node;
  return null;
}

/**
 * The box an element occupies. A `display: contents` wrapper has no box of its
 * own; its children's union is what the reader sees.
 */
export function boxOf(el) {
  let rect = el.getBoundingClientRect();
  if (rect.width < 2 && rect.height < 2 && el.ownerDocument) {
    if (getComputedStyle(el).display !== "contents") return null;
    const range = el.ownerDocument.createRange();
    range.selectNodeContents(el);
    rect = range.getBoundingClientRect();
  }
  if (rect.width < 2 || rect.height < 2) return null;
  const style = getComputedStyle(el);
  if (style.visibility === "hidden") return null;
  return rect;
}

/**
 * Light or dark, read from the background the page actually shows: the first
 * opaque background from the element in the middle of the viewport upwards.
 * An app may paint its theme on an inner container and leave the body light.
 */
function pageTheme() {
  const middle = document.elementFromPoint?.(innerWidth / 2, innerHeight / 2);
  for (let el = middle ?? document.body; el; el = el.parentElement) {
    const m = getComputedStyle(el).backgroundColor.match(/[\d.]+/g);
    if (!m || (m.length > 3 && Number(m[3]) === 0)) continue;
    const [r, g, b] = m.slice(0, 3).map((v) => Number(v) / 255);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.4 ? "dark" : "light";
  }
  return matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function start() {
  const language = labelLanguage(null, navigator.languages);
  const S = {
    on: false,
    paint: false,
    filter: null,
    hover: null,
    pinned: null,
    index: null,
    // The background's pairing generation the index belongs to.
    epoch: -1,
    lastFocus: null,
  };
  let port;
  let host, shadow, theme, layer, legend, popEl, frameEl, panelToken, readerEl, readerToken;
  // One frame for drawing and one for reading the pointer: a pending redraw
  // must not swallow the move that came after it.
  let raf = 0,
    moveRaf = 0,
    hideTimer = 0,
    showTimer = 0,
    scanTimer = 0,
    lastPath = null;
  const infos = new Map();
  // Opaque tokens on this page the background was asked about, and for each
  // the readable reference it answered, "" for none or null while the
  // question is open. Never the registry's whole mapping: only the tokens the
  // page shows, for the index they belong to.
  const opaque = new Map();
  // For each open question, the connection it was asked on: a connection that
  // is lost after send() already replaced it still leaves its questions open.
  const askedOn = new Map();
  const mapped = new Set();
  const unmapped = new Set();
  const inView = new Set();
  let counts = null;
  const io = new IntersectionObserver((entries) => {
    for (const entry of entries)
      if (entry.isIntersecting) inView.add(entry.target);
      else inView.delete(entry.target);
    redraw();
  });

  /* --- connection to the background --- */
  function connect() {
    if (port) return port;
    const opened = extension.runtime.connect({ name: "facet-overlay" });
    port = opened;
    opened.onMessage.addListener(receive);
    opened.onDisconnect.addListener(() => {
      void extension.runtime.lastError;
      if (port !== opened) {
        // send() replaced this connection before it reported the loss: the
        // questions still open on it are asked again on the current one.
        // Questions the current connection carries stay as they are.
        for (const [token, via] of askedOn) {
          if (via !== opened) continue;
          askedOn.delete(token);
          if (opaque.get(token) === null) opaque.delete(token);
        }
        if (port) askTargets();
        return;
      }
      port = null;
      // The background forgot its panels with the connection: a pinned panel
      // could no longer reach this page, so it closes, and so does the reader
      // layer. The next message or a new injection connects again; the page
      // is not polled.
      unpin(false);
      closeReader(false);
      // Questions the lost connection never answered are asked again on the
      // next one.
      for (const [token, target] of opaque) if (target === null) opaque.delete(token);
      askedOn.clear();
    });
    // Connecting again while on (the background was restarted), the page
    // tells whether it paints, so the state it gets back does not undo it.
    opened.postMessage(S.on ? { kind: "hello", paint: S.paint } : { kind: "hello" });
    askTargets();
    return opened;
  }
  /** Posts on the connection that asked; false when the post fails. */
  function answer(message) {
    try {
      port?.postMessage(message);
      return !!port;
    } catch {
      return false;
    }
  }
  /** Posts on the connection, replacing a lost one; returns the one used. */
  function send(message) {
    let via;
    try {
      via = connect();
      via.postMessage(message);
    } catch {
      port = null;
      via = connect();
      via.postMessage(message);
    }
    return via;
  }

  function receive(message) {
    switch (message.kind) {
      case "state":
        // Another pairing generation: the index this page holds belongs to
        // the previous pairing and goes.
        if (message.epoch !== S.epoch) {
          S.epoch = message.epoch;
          dropIndex();
        }
        setOn(message.on, message.paint);
        if (S.on && !S.index) send({ kind: "load" });
        break;
      case "index":
        if (message.epoch !== S.epoch || !S.on) break;
        S.index = message.index;
        infos.clear();
        opaque.clear();
        if (S.hover) S.hover = infoOf(S.hover.el);
        rescan();
        refreshPop();
        break;
      case "targets": {
        if (message.epoch !== S.epoch || !S.index || !Array.isArray(message.tokens)) break;
        const targets = message.targets ?? {};
        for (const token of message.tokens) {
          if (!opaque.has(token)) continue;
          askedOn.delete(token);
          opaque.set(token, typeof targets[token] === "string" ? targets[token] : "");
          infos.delete(token);
        }
        counts = null;
        if (S.hover) {
          S.hover = infoOf(S.hover.el);
          if (S.hover) refreshPop();
          else hidePop();
        }
        drawLegend();
        redraw();
        break;
      }
      case "need-local":
        readLocalFacet({ language }).then(
          (data) => {
            // The background waits for an answer on this connection; records
            // the message cannot carry are reported instead of dropped.
            if (!answer({ kind: "local", ...data }))
              answer({
                kind: "local-failed",
                message: label("ui.browser-overlay.content-records-local-facet-ui-too-large", {}, language),
              });
          },
          (error) => answer({ kind: "local-failed", message: error.message }),
        );
        break;
      case "command":
        if (message.name === "toggle-pin") togglePin();
        if (message.name === "paint") setPaint(!S.paint);
        break;
      case "panel-size":
        if (frameEl && message.token === panelToken) {
          frameEl.dataset.height = String(message.height);
          placePop();
        }
        break;
      case "panel-unpin":
        if (message.token === panelToken) unpin();
        break;
      case "toast":
        toast(message.text);
        break;
      case "layer-open":
        openReader(message.token);
        break;
      case "layer-close":
        if (message.token === readerToken) closeReader(false);
        break;
    }
  }

  /* --- the reader layer ("Open in Atlas") --- */
  function openReader(token) {
    if (!S.on || typeof token !== "string") return;
    const back = S.lastFocus;
    closeReader();
    unpin(false);
    hidePop();
    if (!host?.isConnected) mount();
    readerToken = token;
    readerEl = document.createElement("div");
    readerEl.className = "fx-readerframe";
    const frame = document.createElement("iframe");
    frame.src = extension.runtime.getURL("layer.html") + "#" + token;
    frame.title = label("ui.browser-overlay.content-atlas-record", {}, language);
    readerEl.append(frame);
    theme.append(readerEl);
    S.lastFocus = back;
    frame.addEventListener("load", () => frame.focus(), { once: true });
    drawLegend();
    redraw();
  }
  function closeReader(tell = true) {
    if (!readerEl) return;
    readerEl.remove();
    readerEl = null;
    if (tell && readerToken && port) send({ kind: "layer-close", token: readerToken });
    readerToken = null;
    drawLegend();
    redraw();
    const back = S.lastFocus;
    if (back?.isConnected && back !== document.body) back.focus({ preventScroll: true });
  }

  function dropIndex() {
    S.index = null;
    infos.clear();
    opaque.clear();
    counts = null;
    unpin(false);
    hidePop();
    drawLegend();
    redraw();
  }

  /* --- element state --- */
  function infoOf(el) {
    if (!S.index) return null;
    // Trimmed as Core reads attribute values, so a padded token finds the
    // answer filed under the token itself.
    const value = (el.getAttribute(REF) || "").trim();
    if (!infos.has(value)) infos.set(value, resolveRef(value, S.index, opaque));
    const info = infos.get(value);
    return info ? { ...info, el } : null;
  }

  /* --- layers --- */
  const HOST_STYLE = {
    all: "initial",
    position: "fixed",
    inset: "0",
    "pointer-events": "none",
    "z-index": "2147483647",
    display: "block",
  };
  function mount() {
    if (host?.isConnected) return;
    // A host the page removed (an app that renders <html> again) is replaced:
    // outlines, the legend and the popover are drawn again; a pinned panel
    // closes, its frame went with the old host.
    const remount = !!host;
    if (host) {
      unpin(false);
      closeReader();
      popEl = null;
      host = null;
    }
    host = document.createElement("facet-inspect");
    // Important, so no page rule can make the layer catch the pointer.
    for (const [name, value] of Object.entries(HOST_STYLE))
      host.style.setProperty(name, value, "important");
    shadow = host.attachShadow({ mode: "closed" });
    const style = document.createElement("style");
    style.textContent = css;
    theme = document.createElement("div");
    theme.className = "fx-theme";
    layer = document.createElement("div");
    layer.className = "fx-layer";
    legend = document.createElement("div");
    legend.className = "fx-legend";
    legend.setAttribute("role", "region");
    legend.setAttribute(
      "aria-label",
      label("ui.browser-overlay.content-facet-paint-legend", {}, language),
    );
    legend.hidden = true;
    legend.addEventListener("click", onLegendClick);
    theme.append(layer, legend);
    shadow.append(style, theme);
    document.documentElement.append(host);
    if (remount) {
      counts = null;
      drawLegend();
      if (S.hover) showPop(S.hover);
    }
  }
  function unmount() {
    host?.remove();
    host = null;
    popEl = frameEl = null;
  }

  function box(el, rect, tone, options = {}) {
    const b = document.createElement("div");
    b.className = "fx-box";
    b.dataset.tone = tone;
    if (options.hover) b.dataset.hover = "";
    if (options.dim) b.dataset.dim = "";
    const pad = 3;
    Object.assign(b.style, {
      left: rect.left - pad + "px",
      top: rect.top - pad + "px",
      width: rect.width + pad * 2 + "px",
      height: rect.height + pad * 2 + "px",
    });
    layer.append(b);
  }

  // A `display: contents` wrapper never intersects anything, so the
  // IntersectionObserver cannot report it; boxOf() measures its children.
  const boxless = (el) => getComputedStyle(el).display === "contents";
  function draw() {
    raf = 0;
    if (!S.on) return;
    if (!host?.isConnected) mount();
    theme.dataset.theme = pageTheme();
    layer.textContent = "";
    // The reader layer covers the page; nothing is outlined under it.
    if (readerEl) return;
    if (S.paint && S.index) {
      for (const el of mapped) {
        if (!inView.has(el) && !boxless(el)) continue;
        const kind = infoOf(el) ? "mark" : "none";
        if (S.filter && S.filter !== kind) continue;
        const rect = boxOf(el);
        if (rect) box(el, rect, kind);
      }
      if (S.filter !== "mark")
        for (const el of unmapped) {
          if (!inView.has(el) && !boxless(el)) continue;
          const rect = boxOf(el);
          if (rect) box(el, rect, "none");
        }
    }
    const target = S.pinned || S.hover;
    if (target?.el.isConnected) {
      const rect = boxOf(target.el);
      if (rect) box(target.el, rect, "mark", { hover: true });
    }
    placePop();
  }
  function redraw() {
    if (!raf && S.on) raf = requestAnimationFrame(draw);
  }

  /* --- scanning the page --- */
  function rescan() {
    clearTimeout(scanTimer);
    scanTimer = 0;
    if (!S.on) return;
    const nextMapped = new Set(document.querySelectorAll(`[${REF}]`));
    const nextUnmapped = new Set(
      [...document.querySelectorAll(INTERACTIVE)].filter(
        (el) => !el.closest(`[${REF}]`),
      ),
    );
    for (const el of [...mapped, ...unmapped])
      if (!nextMapped.has(el) && !nextUnmapped.has(el)) {
        io.unobserve(el);
        inView.delete(el);
      }
    for (const el of [...nextMapped, ...nextUnmapped])
      if (!mapped.has(el) && !unmapped.has(el)) io.observe(el);
    mapped.clear();
    unmapped.clear();
    for (const el of nextMapped) mapped.add(el);
    for (const el of nextUnmapped) unmapped.add(el);
    if (S.hover && !S.hover.el.isConnected) hidePop();
    if (S.pinned && !S.pinned.el.isConnected) unpin(false);
    askTargets();
    counts = null;
    drawLegend();
    redraw();
  }
  /**
   * Asks the background which references the page's new opaque tokens stand
   * for. Until it answers, and when it knows none, such an element is
   * unmapped.
   */
  function askTargets() {
    if (!S.index) return;
    const tokens = [];
    for (const el of mapped) {
      const value = (el.getAttribute(REF) || "").trim();
      if (isSurfaceToken(value) && !opaque.has(value)) {
        opaque.set(value, null);
        tokens.push(value);
      }
    }
    // In parts of 1000: the background reads at most 5000 tokens per question.
    for (let from = 0; from < tokens.length; from += 1000) {
      const part = tokens.slice(from, from + 1000);
      const via = send({ kind: "targets", tokens: part, epoch: S.epoch });
      for (const token of part) askedOn.set(token, via);
    }
  }
  function scheduleScan() {
    if (!scanTimer) scanTimer = setTimeout(rescan, 250);
  }
  const mutations = new MutationObserver((records) => {
    if (host && !host.isConnected) redraw();
    if (records.every((r) => r.target === host || r.addedNodes[0] === host || r.removedNodes[0] === host)) return;
    scheduleScan();
  });

  /**
   * Rendered elements that carry a reference the index resolves, and
   * interactive ones that do not (a reference to an unknown record counts as
   * none).
   */
  function tally() {
    const c = { mark: 0, none: 0 };
    for (const el of mapped) if (boxOf(el)) c[infoOf(el) ? "mark" : "none"]++;
    for (const el of unmapped) if (boxOf(el)) c.none++;
    return c;
  }

  /* --- popover --- */
  const narrow = () => innerWidth <= 640;
  function showPop(info) {
    if (!S.on || !S.index) return;
    if (!host?.isConnected) return mount();
    if (!popEl) {
      popEl = document.createElement("div");
      popEl.className = "fx-pop";
      popEl.setAttribute("role", "dialog");
      popEl.addEventListener("click", onPopClick);
      theme.append(popEl);
    }
    popEl.setAttribute("aria-label", "FACET: " + info.feature.id);
    if (popEl.dataset.for !== info.value) {
      popEl.innerHTML = popoverHTML(info, {
        language,
        links: linksFor(info),
      });
      popEl.dataset.for = info.value;
      fitActions(popEl);
      popEl.style.animation = "none";
      void popEl.offsetWidth;
      popEl.style.animation = "";
    }
    placePop();
  }
  function refreshPop() {
    if (popEl && S.hover) {
      delete popEl.dataset.for;
      showPop(S.hover);
    }
  }
  function hidePop() {
    clearTimeout(showTimer);
    S.hover = null;
    popEl?.remove();
    popEl = null;
    redraw();
  }
  /**
   * The area the popover keeps clear of: the element and a tooltip the page
   * shows beside it (`role="tooltip"`), so neither covers the other.
   */
  function anchorRect(el) {
    const r = el.getBoundingClientRect();
    let { left, top, right, bottom } = r;
    for (const tip of document.querySelectorAll('[role="tooltip"]')) {
      const t = tip.getBoundingClientRect();
      if (t.width < 2 || t.height < 2) continue;
      const style = getComputedStyle(tip);
      if (style.visibility === "hidden" || style.display === "none" || style.opacity === "0")
        continue;
      const near =
        t.right > r.left - 40 && t.left < r.right + 40 && t.bottom > r.top - 48 && t.top < r.bottom + 48;
      if (!near) continue;
      left = Math.min(left, t.left);
      top = Math.min(top, t.top);
      right = Math.max(right, t.right);
      bottom = Math.max(bottom, t.bottom);
    }
    return { left, top, right, bottom, width: right - left, height: bottom - top };
  }
  function placeBox(node, info, width, height) {
    if (narrow()) {
      node.style.left = node.style.top = "";
      return;
    }
    const r = anchorRect(info.el);
    const vw = innerWidth,
      vh = innerHeight,
      gap = 10,
      top0 = 8;
    let h = height;
    node.style.maxHeight = "";
    const below = vh - r.bottom - gap - 8,
      above = r.top - gap - top0;
    let top;
    if (h <= below) top = r.bottom + gap;
    else if (h <= above) top = r.top - gap - h;
    else {
      const side = below >= above ? "below" : "above";
      const room = Math.max(side === "below" ? below : above, 220);
      node.style.maxHeight = room + "px";
      h = Math.min(h, room);
      top =
        side === "below"
          ? Math.min(r.bottom + gap, vh - 8 - h)
          : Math.max(top0, r.top - gap - h);
    }
    let left = Math.min(Math.max(8, r.left), vw - width - 8);
    if (r.right > vw - 40 && r.width < width) left = Math.max(8, r.right - width);
    node.style.left = left + "px";
    node.style.top = Math.max(top0, top) + "px";
    return h;
  }
  function placePop() {
    if (frameEl && S.pinned) {
      const wanted = Number(frameEl.dataset.height) || 480;
      const h = placeBox(frameEl, S.pinned, frameEl.offsetWidth || 440, wanted);
      frameEl.style.height = (narrow() ? Math.min(wanted, innerHeight * 0.72) : h) + "px";
      return;
    }
    if (!popEl) return;
    const info = S.hover;
    if (!info || !info.el.isConnected) return hidePop();
    placeBox(popEl, info, popEl.offsetWidth, popEl.offsetHeight);
  }
  function scheduleHide() {
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => {
      if (!S.pinned) hidePop();
    }, 260);
  }

  function linksFor(info) {
    const meta = S.index?.meta ?? {};
    const id = info.feature.id;
    const atlas = meta.atlasTemplate
      ? meta.atlasTemplate.replace("{route}", `/record/${id.split("/").map(encodeURIComponent).join("/")}`)
      : "";
    const anchor = info.feature.anchor;
    const source =
      anchor && meta.sourceTemplate
        ? meta.sourceTemplate
            .replace("{path}", anchor.path.split("/").map(encodeURIComponent).join("/"))
            .replace("{line}", String(anchor.line))
        : "";
    return { atlas, source };
  }

  function onPopClick(event) {
    const t = event.target.closest("button, a");
    if (!t) return;
    const info = S.hover;
    if (!info) return;
    if (t.hasAttribute("data-pin")) pin(info);
  }

  /* --- pinned panel --- */
  function pin(info) {
    if (!info || !host) return;
    S.lastFocus = document.activeElement;
    S.pinned = info;
    clearTimeout(hideTimer);
    popEl?.remove();
    popEl = null;
    S.hover = null;
    panelToken = crypto.randomUUID();
    frameEl = document.createElement("div");
    frameEl.className = "fx-frame";
    const frame = document.createElement("iframe");
    frame.src = extension.runtime.getURL("panel.html") + "#" + panelToken;
    frame.title = label("ui.browser-overlay.content-facet-pinned-panel", {}, language);
    frame.allow = "clipboard-write";
    frameEl.append(frame);
    theme.append(frameEl);
    const { el, ...data } = info;
    send({
      kind: "panel-open",
      token: panelToken,
      payload: {
        info: data,
        links: linksFor(info),
        theme: pageTheme(),
        language,
      },
    });
    placePop();
    redraw();
    frame.addEventListener("load", () => frame.focus(), { once: true });
  }
  function unpin(restoreFocus = true) {
    if (!S.pinned) return;
    const el = S.pinned.el;
    S.pinned = null;
    frameEl?.remove();
    frameEl = null;
    // Without a connection the background has no panel left to close.
    if (panelToken && port) send({ kind: "panel-close", token: panelToken });
    panelToken = null;
    redraw();
    if (!restoreFocus) return;
    const back = S.lastFocus;
    if (back?.isConnected && back !== document.body) back.focus({ preventScroll: true });
    else if (el.isConnected && el.matches("button, a, [tabindex]"))
      el.focus({ preventScroll: true });
  }
  function togglePin() {
    if (!S.on) return;
    if (S.pinned) return unpin();
    const el = S.hover?.el ?? referencedOn([document.activeElement], host);
    const info = S.hover ?? (el && infoOf(el));
    if (info) pin(info);
  }

  /* --- hover and focus: listeners only read, never cancel --- */
  function onMove(event) {
    if (!S.on || readerEl || event.pointerType === "touch") return;
    lastPath = event.composedPath();
    if (!moveRaf) moveRaf = requestAnimationFrame(hoverFrame);
  }
  function hoverFrame() {
    moveRaf = 0;
    const path = lastPath;
    lastPath = null;
    if (path && !S.pinned) {
      const el = referencedOn(path, host);
      if (el === undefined) {
        // Over the overlay's own popover: keep it.
        clearTimeout(hideTimer);
      } else {
        const info = el && infoOf(el);
        if (!info) {
          if (S.hover) scheduleHide();
        } else {
          clearTimeout(hideTimer);
          if (S.hover?.el !== el) {
            clearTimeout(showTimer);
            const show = () => {
              S.hover = infoOf(el);
              if (S.hover) showPop(S.hover);
              redraw();
            };
            if (S.hover) show();
            else showTimer = setTimeout(show, 110);
          }
        }
      }
    }
    draw();
  }
  function onFocus(event) {
    if (!S.on || S.pinned) return;
    const target = event.composedPath()[0];
    if (!target?.matches?.(":focus-visible")) return;
    const el = referencedOn(event.composedPath(), host);
    const info = el && infoOf(el);
    if (!info) return;
    clearTimeout(hideTimer);
    clearTimeout(showTimer);
    S.hover = info;
    showPop(info);
    redraw();
  }
  function onBlur() {
    if (S.hover && !S.pinned) scheduleHide();
  }
  function onLeave(event) {
    if (!event.relatedTarget && S.hover && !S.pinned) {
      clearTimeout(showTimer);
      scheduleHide();
    }
  }
  // The browser's commands own Alt+Shift+F and Alt+Shift+P; this only
  // answers when a key reaches the page anyway. The event is never cancelled,
  // so the page's own shortcuts and Escape still work.
  function onKey(event) {
    if (!S.on) return;
    if (event.altKey && event.shiftKey && event.code === "KeyF") togglePin();
    else if (event.altKey && event.shiftKey && event.code === "KeyP") setPaint(!S.paint);
    else if (event.key === "Escape") {
      if (readerEl) closeReader();
      else if (S.pinned) unpin();
      else if (S.hover) hidePop();
    }
  }

  /* --- paint mode and legend --- */
  function setPaint(value) {
    S.paint = !!value && S.on;
    if (!S.paint) S.filter = null;
    send({ kind: "paint", paint: S.paint });
    drawLegend();
    redraw();
  }
  function drawLegend() {
    if (!legend) return;
    if (!S.paint || !S.index || readerEl) {
      legend.hidden = true;
      legend.textContent = "";
      return;
    }
    counts ??= tally();
    legend.hidden = false;
    legend.innerHTML = legendHTML(counts, { filter: S.filter, language });
  }
  function onLegendClick(event) {
    const t = event.target.closest("button");
    if (!t) return;
    if (t.hasAttribute("data-paint-off")) return setPaint(false);
    if (t.dataset.filter !== undefined) {
      S.filter =
        t.dataset.filter && S.filter !== t.dataset.filter ? t.dataset.filter : null;
      drawLegend();
      redraw();
    }
  }

  function toast(text) {
    if (!theme) return;
    const t = document.createElement("div");
    t.className = "fx-toast";
    t.setAttribute("role", "status");
    t.textContent = text;
    theme.append(t);
    setTimeout(() => t.remove(), 1800);
  }

  /* --- on and off --- */
  function setOn(on, paint = false) {
    if (on && !S.on) {
      S.on = true;
      mount();
      addEventListener("pointermove", onMove, { capture: true, passive: true });
      document.addEventListener("focusin", onFocus, true);
      document.addEventListener("focusout", onBlur, true);
      document.addEventListener("mouseout", onLeave, true);
      addEventListener("keydown", onKey, true);
      addEventListener("scroll", redraw, { capture: true, passive: true });
      addEventListener("resize", redraw, { passive: true });
      mutations.observe(document.documentElement, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: [REF, "hidden", "class", "style", "open"],
      });
      globalThis.navigation?.addEventListener?.("currententrychange", scheduleScan);
      rescan();
    } else if (!on && S.on) {
      S.on = false;
      S.paint = false;
      S.filter = null;
      unpin(false);
      closeReader();
      hidePop();
      removeEventListener("pointermove", onMove, { capture: true });
      document.removeEventListener("focusin", onFocus, true);
      document.removeEventListener("focusout", onBlur, true);
      document.removeEventListener("mouseout", onLeave, true);
      removeEventListener("keydown", onKey, true);
      removeEventListener("scroll", redraw, { capture: true });
      removeEventListener("resize", redraw);
      mutations.disconnect();
      globalThis.navigation?.removeEventListener?.("currententrychange", scheduleScan);
      io.disconnect();
      mapped.clear();
      unmapped.clear();
      inView.clear();
      S.index = null;
      infos.clear();
      opaque.clear();
      counts = null;
      unmount();
    }
    if (S.on && S.paint !== !!paint) {
      S.paint = !!paint;
      if (!S.paint) S.filter = null;
    }
    drawLegend();
    redraw();
  }

  connect();
  return {
    /** Connects again after the background lost the connection. */
    reconnect() {
      try {
        if (!port) connect();
        return true;
      } catch {
        return false;
      }
    },
    /** Removes everything this instance added to the page. */
    dispose() {
      setOn(false);
      port?.disconnect();
      port = null;
    },
  };
}

// A second injection into the same page reaches the running instance: it
// connects again instead of drawing a second overlay. An instance whose
// extension was reloaded cannot connect and gives way to a new one.
if (typeof document !== "undefined") {
  const running = globalThis.__facetInspect;
  if (!running?.reconnect?.()) {
    try {
      running?.dispose?.();
    } catch {
      // Its extension is gone; what it drew goes with the new instance's mount.
    }
    globalThis.__facetInspect = start();
  }
}
