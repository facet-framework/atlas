// The host owns mobile viewport focus and leaving Atlas; Atlas itself is unchanged.
import { label, labelLanguage } from "../labels.mjs";
export function mobileHost({
  panel,
  frame,
  stateLabel,
  provider,
  onMode,
  page = window,
}) {
  const media = page.matchMedia("(max-width: 767px)");
  const saved = {
    height: panel.style.height,
    minHeight: panel.style.minHeight,
    frameMin: frame.style.minHeight,
    label: stateLabel.style.display,
  };
  let locked = false,
    disposed = false,
    dialogHost,
    dialog,
    anchor = 0,
    lastY = page.scrollY;
  const anchorAt = () => panel.getBoundingClientRect().top + page.scrollY;
  function jump(y) {
    page.scrollTo({ top: y, behavior: "instant" });
  }
  function mode(next) {
    if (locked !== next) {
      locked = next;
      onMode(next);
    }
  }
  function enter() {
    if (disposed || !media.matches) return;
    panel.style.height = "100dvh";
    panel.style.minHeight = "0";
    frame.style.minHeight = "0";
    stateLabel.style.display = "none";
    anchor = anchorAt();
    lastY = anchor;
    mode(true);
    jump(anchor);
  }
  function dismiss() {
    if (dialog?.open) dialog.close("cancel");
  }
  function desktop() {
    dismiss();
    mode(false);
    panel.style.height = saved.height;
    panel.style.minHeight = saved.minHeight;
    frame.style.minHeight = saved.frameMin;
    stateLabel.style.display = saved.label;
  }
  function requestExit() {
    if (!locked || !media.matches || dialog?.open || disposed) return;
    const language = labelLanguage(null, [page.navigator.language]);
    dialogHost = page.document.createElement("div");
    dialogHost.id = "facet-atlas-mobile-confirm";
    const shadow = dialogHost.attachShadow({ mode: "open" });
    const css = page.document.createElement("style");
    css.textContent = `dialog{box-sizing:border-box;width:min(90vw,380px);padding:24px;border:1px solid var(--borderColor-default,#d1d9e0);border-radius:12px;background:var(--bgColor-default,#fff);color:var(--fgColor-default,#1f2328);font:14px/1.5 system-ui;box-shadow:0 16px 48px #0004}dialog::backdrop{background:#0008}h2{font:600 18px/1.4 system-ui;margin:0 0 24px}.actions{display:flex;gap:8px;flex-wrap:wrap}button{padding:9px 12px;border:1px solid var(--borderColor-default,#d1d9e0);border-radius:6px;font:500 14px system-ui;cursor:pointer;background:var(--bgColor-muted,#f6f8fa);color:inherit}button:focus-visible{outline:2px solid #0969da;outline-offset:3px}button[data-confirm]{background:#0969da;color:#fff;border-color:#0969da}`;
    dialog = page.document.createElement("dialog");
    dialog.setAttribute("aria-labelledby", "facet-mobile-heading");
    const heading = page.document.createElement("h2");
    heading.id = "facet-mobile-heading";
    heading.textContent = label(
      "ui.browser-extension-hosts.mobile-host-show-provider-navigation",
      { provider },
      language,
    );
    const actions = page.document.createElement("div");
    actions.className = "actions";
    const cancel = page.document.createElement("button");
    cancel.textContent = label("ui.browser-extension-hosts.mobile-host-stay-atlas", {}, language);
    cancel.autofocus = true;
    const confirm = page.document.createElement("button");
    confirm.dataset.confirm = "";
    confirm.textContent = label("ui.browser-extension-hosts.mobile-host-show-navigation", {}, language);
    cancel.onclick = () => dialog.close("cancel");
    confirm.onclick = () => dialog.close("confirm");
    actions.append(cancel, confirm);
    dialog.append(heading, actions);
    shadow.append(css, dialog);
    page.document.body.append(dialogHost);
    dialog.addEventListener(
      "close",
      () => {
        const approved = dialog.returnValue === "confirm";
        dialogHost?.remove();
        dialogHost = null;
        dialog = null;
        if (approved && !disposed) {
          mode(false);
          jump(0);
        } else if (!disposed && media.matches) jump(anchor);
      },
      { once: true },
    );
    dialog.showModal();
  }
  function scroll() {
    if (disposed || !media.matches || !panel.isConnected) return;
    anchor = anchorAt();
    if (locked) {
      if (page.scrollY < anchor - 3) {
        const movedUp = page.scrollY < lastY - 3;
        jump(anchor);
        if (movedUp) requestExit();
      } else if (page.scrollY > anchor + 3) jump(anchor);
      lastY = anchor;
    } else if (!dialog && page.scrollY >= anchor && anchor > 0) enter();
  }
  function resize() {
    if (media.matches) {
      if (locked) enter();
    } else desktop();
  }
  function wheel(event) {
    if (locked && event.deltaY < -8) {
      event.preventDefault();
      requestExit();
    }
  }
  // Touches over the reader are handled inside the extension iframe. This
  // covers a gesture on the host's own remaining surface or a scrollbar move.
  let startY;
  function touchStart(event) {
    startY = event.touches.length === 1 ? event.touches[0].clientY : undefined;
  }
  function touchMove(event) {
    if (
      locked &&
      startY !== undefined &&
      event.touches[0]?.clientY - startY > 48
    ) {
      event.preventDefault();
      startY = undefined;
      requestExit();
    }
  }
  page.addEventListener("scroll", scroll, { passive: true });
  page.addEventListener("resize", resize);
  page.addEventListener("wheel", wheel, { passive: false });
  page.addEventListener("touchstart", touchStart, { passive: true });
  page.addEventListener("touchmove", touchMove, { passive: false });
  const onMedia = () => {
    if (media.matches) enter();
    else desktop();
  };
  media.addEventListener("change", onMedia);
  page.requestAnimationFrame(enter);
  return {
    enter,
    requestExit,
    dispose() {
      disposed = true;
      dismiss();
      dialogHost?.remove();
      page.removeEventListener("scroll", scroll);
      page.removeEventListener("resize", resize);
      page.removeEventListener("wheel", wheel);
      page.removeEventListener("touchstart", touchStart);
      page.removeEventListener("touchmove", touchMove);
      media.removeEventListener("change", onMedia);
    },
  };
}
