// Firefox's native Promise API, with support for older Chromium MV3 builds.
export const extension = globalThis.browser ?? globalThis.chrome;
