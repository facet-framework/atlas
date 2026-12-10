// What the overlay's extension frames (the pinned panel and the reader layer)
// share: their keyboard shortcuts and keeping the background alive while they
// are open.
// @facet: workspace/hosting/inspect-overlay
// @facet-role: related

/**
 * The shortcuts' actions remove the frame the key was pressed in, so they run
 * when the key is released, not when it is pressed: a frame removed between a
 * key's keydown and its keyup never acknowledges the keyup. In Chromium 153
 * and 158 the DevTools input command for that keyup then never returns,
 * although the page itself keeps receiving input.
 *
 * Calls `act(name)` when a key whose keydown `pick(event)` named is released
 * in `target`. `pick` returns an action name or a falsy value; a named keydown
 * has its default prevented. A keyup without its keydown here does nothing,
 * and leaving the frame forgets a pressed key.
 */
export function onKeyRelease(target, pick, act) {
  let pressed = null;
  target.addEventListener("keydown", (event) => {
    const name = pick(event);
    if (!name) return;
    event.preventDefault();
    pressed = { code: event.code, name };
  });
  target.addEventListener("keyup", (event) => {
    if (!pressed || event.code !== pressed.code) return;
    const { name } = pressed;
    pressed = null;
    act(name);
  });
  target.addEventListener("blur", () => {
    pressed = null;
  });
}

/** How often an open frame tells the background it is still there. */
export const KEEPALIVE_MS = 20000;

/**
 * Keeps the background running while the frame is open. Chromium stops an
 * extension's background after 30 seconds without an event, and an open port
 * alone is none; a stopped background drops its ports, and the content script
 * then closes the panel or the reader layer. A message on the frame's port
 * every 20 seconds counts as an event. Stops with the port.
 */
export function keepAlive(port, token, every = KEEPALIVE_MS) {
  const timer = setInterval(() => {
    try {
      port.postMessage({ kind: "keepalive", token });
    } catch {
      clearInterval(timer);
    }
  }, every);
  port.onDisconnect.addListener(() => clearInterval(timer));
  return () => clearInterval(timer);
}
