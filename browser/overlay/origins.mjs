// Which pages the overlay may pair, and the match pattern that grants one.
// @facet: workspace/hosting/inspect-overlay
// @facet-role: related

/** Loopback origins; their port is part of the origin, not of the pattern. */
export const isLoopback = (origin) =>
  /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin);

/** The origin a page may be paired from: https, or http on loopback. */
export function pageOrigin(url) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "https:" || isLoopback(parsed.origin))
      return parsed.origin;
  } catch {
    /* Not a web page. */
  }
  return null;
}

/**
 * The match pattern that grants one origin. Match patterns carry no port, so
 * a loopback grant covers every port; the background checks the exact origin
 * against the pairing before the overlay reads anything.
 */
export const originPattern = (origin) => {
  const url = new URL(origin);
  return `${url.protocol}//${url.hostname}/*`;
};
