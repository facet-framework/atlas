/**
 * The "ink & paper" motion of the Book, for the parts CSS cannot do alone:
 * the leaving page, the title that flies from the index, the notes that ink in.
 *
 * Durations and the easing are read from the design-system tokens at run time, so
 * script and CSS move with the same clock. Every animation here only decorates a
 * state that is already set: nothing waits for it, and the next one cancels it.
 *
 * @facet: customization/documents/wiki-plugin
 * @facet-role: related
 */

export type MotionToken = "hit" | "enter" | "move";

/** A duration token in milliseconds, read from `el`'s computed style. */
export function durationOf(el: Element, token: MotionToken): number {
  const raw = getComputedStyle(el)
    .getPropertyValue(`--t-motion-duration-${token}`)
    .trim();
  const value = parseFloat(raw);
  if (Number.isNaN(value)) return 0;
  return raw.endsWith("ms") ? value : value * 1000;
}

/** The design system's ease-out curve, for WAAPI. */
export function easeOutOf(el: Element): string {
  return (
    getComputedStyle(el).getPropertyValue("--t-motion-ease-out").trim() ||
    "ease-out"
  );
}

/** The gap between two notes that ink in together: a quarter of a hit. */
export function staggerOf(el: Element): number {
  return durationOf(el, "hit") / 4;
}

/** The leaving page drifts this far up while it fades. */
export const DRIFT_PX = 12;

/** Whether the document can run Web Animations; without them every page is simply shown. */
const animates = (el: Element) => typeof el.animate === "function";

/** Cancels every running animation on `el` so the next one starts from rest. */
export function settle(el: Element | null | undefined) {
  if (el && animates(el))
    el.getAnimations().forEach((animation) => animation.cancel());
}

/**
 * Lays a copy of `leaf` over the page where it stands and lets it fade and drift
 * up. The copy is inert and takes no pointer, so the new page under it is live at
 * once. `layer` is a fixed, full-viewport host; any older copy in it is removed first.
 */
export function leaveGhost(
  layer: HTMLElement,
  leaf: HTMLElement,
  reduced: boolean,
) {
  layer.replaceChildren();
  if (!animates(layer)) return;
  const rect = leaf.getBoundingClientRect();
  if (rect.bottom < 0 || rect.top > window.innerHeight) return;
  const ghost = leaf.cloneNode(true) as HTMLElement;
  ghost.querySelectorAll("[id]").forEach((node) => node.removeAttribute("id"));
  ghost.setAttribute("inert", "");
  ghost.classList.add("book-ghost");
  ghost.style.top = `${rect.top}px`;
  ghost.style.left = `${rect.left}px`;
  ghost.style.width = `${rect.width}px`;
  // The spread is a subgrid of the page; alone in the layer it keeps its tracks as drawn.
  // The parent's tracks resolve to pixels; the subgrid's own value does not.
  ghost.style.gridTemplateColumns = getComputedStyle(
    leaf.parentElement ?? leaf,
  ).gridTemplateColumns;
  layer.append(ghost);
  const animation = ghost.animate(
    reduced
      ? [{ opacity: 1 }, { opacity: 0 }]
      : [
          { opacity: 1, transform: "translateY(0)" },
          { opacity: 0, transform: `translateY(-${DRIFT_PX}px)` },
        ],
    {
      // The old page clears quickly (a hit) so the two pages barely overlap.
      duration: durationOf(layer, "hit"),
      easing: easeOutOf(layer),
      fill: "forwards",
    },
  );
  animation.onfinish = () => ghost.remove();
  animation.oncancel = () => ghost.remove();
}

/**
 * The new title sets in. From the index it flies from the link that was pressed
 * (a FLIP on the title); otherwise it sharpens from a slight blur while its
 * letters close up. Reduced motion only fades.
 */
export function setTitle(
  title: HTMLElement,
  from: DOMRect | null,
  reduced: boolean,
) {
  if (!animates(title)) return;
  settle(title);
  const easing = easeOutOf(title);
  if (reduced) {
    title.animate([{ opacity: 0 }, { opacity: 1 }], {
      duration: durationOf(title, "enter"),
      easing,
    });
    return;
  }
  if (from) {
    const to = title.getBoundingClientRect();
    const fromSize = from.height;
    const lineHeight = parseFloat(getComputedStyle(title).lineHeight) || 1;
    const scale = Math.min(1, fromSize / lineHeight);
    title.animate(
      [
        {
          transformOrigin: "0 0",
          transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${scale})`,
          opacity: 0.4,
        },
        { transformOrigin: "0 0", transform: "none", opacity: 1 },
      ],
      { duration: durationOf(title, "move"), easing },
    );
    return;
  }
  title.animate(
    [
      { opacity: 0, filter: "blur(6px)", letterSpacing: "0.04em" },
      { opacity: 1, filter: "blur(0)", letterSpacing: "-0.02em" },
    ],
    { duration: durationOf(title, "move"), easing },
  );
}

/** The new page's body rises into place a beat after the title. */
export function setBody(body: HTMLElement, reduced: boolean) {
  if (!animates(body)) return;
  settle(body);
  const hit = durationOf(body, "hit");
  body.animate(
    reduced
      ? [{ opacity: 0 }, { opacity: 1 }]
      : [
          { opacity: 0, transform: `translateY(${DRIFT_PX}px)` },
          { opacity: 1, transform: "translateY(0)" },
        ],
    {
      duration: durationOf(body, "enter"),
      delay: reduced ? 0 : hit,
      easing: easeOutOf(body),
      fill: "backwards",
    },
  );
}

/** A note inks in: it sharpens from a soft blur as it appears. */
export function inkIn(note: HTMLElement, order: number, reduced: boolean) {
  if (!animates(note)) return;
  if (reduced) return;
  note.animate(
    [
      { opacity: 0, filter: "blur(3px)", translate: "0 4px" },
      { opacity: 1, filter: "blur(0)", translate: "0 0" },
    ],
    {
      duration: durationOf(note, "enter"),
      delay: order * staggerOf(note),
      easing: easeOutOf(note),
      fill: "backwards",
    },
  );
}

/** Whether the reader asked for less motion, or the story forces it. */
export function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}
