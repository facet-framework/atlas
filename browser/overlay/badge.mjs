// The toolbar button's state per tab: the FACET mark in colour while the
// overlay is on and greyed while it is off, with a badge ON, P (paint) or OFF
// on a paired page and none elsewhere.
// @facet: workspace/hosting/inspect-overlay
// @facet-role: related

const INK = [20, 24, 36];
const SIGNAL = [58, 92, 224];
const GREY = [138, 147, 166];

/**
 * The FACET mark (two blocks, ink and signal, on a 100 grid) as RGBA pixels
 * of a square icon. Off draws both blocks grey and translucent.
 */
export function markPixels(size, on) {
  const data = new Uint8ClampedArray(size * size * 4);
  const scale = size / 100;
  const blocks = [
    [0, on ? INK : GREY],
    [56, on ? SIGNAL : GREY],
  ];
  const alpha = on ? 255 : 150;
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const gx = (x + 0.5) / scale,
        gy = (y + 0.5) / scale;
      if (gy < 11 || gy > 89) continue;
      for (const [left, colour] of blocks)
        if (gx >= left && gx <= left + 44) {
          const i = (y * size + x) * 4;
          data.set([...colour, alpha], i);
        }
    }
  return data;
}

function image(size, on) {
  const data = markPixels(size, on);
  return typeof ImageData === "function"
    ? new ImageData(data, size, size)
    : { width: size, height: size, data };
}

/** The badge a tab shows: text, colour and whether the mark is greyed. */
export function badgeFor({ paired, on, paint }) {
  if (!paired) return { text: "", on: false };
  if (!on) return { text: "OFF", color: "#6b7386", on: false };
  return { text: paint ? "P" : "ON", color: "#1f8a5b", on: true };
}

/** Draws `badgeFor(state)` on the toolbar button of one tab. */
export async function showBadge(api, tabId, state) {
  const action = api.action ?? api.browserAction;
  if (!action || tabId === undefined) return;
  const badge = badgeFor(state);
  try {
    await action.setBadgeText({ tabId, text: badge.text });
    if (badge.text) {
      await action.setBadgeBackgroundColor({ tabId, color: badge.color });
      await action.setBadgeTextColor?.({ tabId, color: "#ffffff" });
    }
    await action.setIcon({
      tabId,
      imageData: { 16: image(16, badge.on), 32: image(32, badge.on) },
    });
  } catch {
    // A tab that closed in between has no button to draw on.
  }
}

/** The greyed mark for every tab the overlay has not turned on. */
export async function defaultIcon(api) {
  const action = api.action ?? api.browserAction;
  try {
    await action?.setIcon({ imageData: { 16: image(16, false), 32: image(32, false) } });
  } catch {
    // Without a drawing surface the browser keeps its own placeholder.
  }
}
