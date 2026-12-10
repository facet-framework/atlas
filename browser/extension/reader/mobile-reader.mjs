export function canScrollUp(target, doc) {
  for (
    let node = target?.nodeType === 1 ? target : target?.parentElement;
    node;
    node = node.parentElement
  ) {
    if (node.scrollTop > 1 && node.scrollHeight > node.clientHeight)
      return true;
  }
  return (doc.scrollingElement?.scrollTop || 0) > 1;
}
export function installMobileReader(port, page = window) {
  let locked = false,
    touchY;
  const root = page.document.documentElement;
  const previous = root.style.overscrollBehaviorY;
  const media = page.matchMedia("(max-width: 767px)");
  const interactive = (node) =>
    node?.closest?.(
      'canvas, input, textarea, select, [contenteditable="true"], [role="slider"], dialog',
    );
  const atStart = (event) =>
    locked &&
    media.matches &&
    !interactive(event.target) &&
    !canScrollUp(event.target, page.document);
  const exit = (event) => {
    event.preventDefault();
    port.postMessage({ kind: "facet-reader-exit" });
  };
  const wheel = (event) => {
    if (event.deltaY < -8 && atStart(event)) exit(event);
  };
  const start = (event) => {
    touchY = event.touches.length === 1 ? event.touches[0].clientY : undefined;
  };
  const move = (event) => {
    if (
      touchY !== undefined &&
      event.touches[0]?.clientY - touchY > 48 &&
      atStart(event)
    ) {
      touchY = undefined;
      exit(event);
    }
  };
  const key = (event) => {
    if (["ArrowUp", "PageUp", "Home"].includes(event.key) && atStart(event))
      exit(event);
  };
  port.onMessage.addListener((message) => {
    if (message.kind === "facet-mobile-mode") {
      locked = message.locked === true;
      root.style.overscrollBehaviorY = locked ? "contain" : previous;
    }
  });
  page.addEventListener("wheel", wheel, { passive: false });
  page.addEventListener("touchstart", start, { passive: true });
  page.addEventListener("touchmove", move, { passive: false });
  page.addEventListener("keydown", key);
  return () => {
    root.style.overscrollBehaviorY = previous;
    page.removeEventListener("wheel", wheel);
    page.removeEventListener("touchstart", start);
    page.removeEventListener("touchmove", move);
    page.removeEventListener("keydown", key);
  };
}
