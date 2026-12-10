/** How wide the product page may grow on a wide screen: the page's own
 * width (`standard`), wider (`wide`), or to the edges of the screen with a
 * small gutter (`max`). frame.css draws each step; below 768 px the page is
 * as wide as the screen anyway, and the steps do nothing there. */

export const PRODUCT_WIDTHS = ["standard", "wide", "max"] as const;
export type ProductWidth = (typeof PRODUCT_WIDTHS)[number];

/** The step after `width`: Standard, Wide, Max, and round to Standard again. */
export function nextWidth(width: ProductWidth): ProductWidth {
  return PRODUCT_WIDTHS[(PRODUCT_WIDTHS.indexOf(width) + 1) % PRODUCT_WIDTHS.length];
}

/** The name of each step, as its button shows it, and the button's name for
 * going to it. */
export const WIDTH_NAMES = {
  standard: "ui.screens-frame.productwidth-width-standard",
  wide: "ui.screens-frame.productwidth-width-wide",
  max: "ui.screens-frame.productwidth-width-max",
} as const;
export const WIDTH_NEXT_NAMES = {
  standard: "ui.screens-frame.productwidth-next-width-standard",
  wide: "ui.screens-frame.productwidth-next-width-wide",
  max: "ui.screens-frame.productwidth-next-width-max",
} as const;
