/** Whether the browser can draw the 3D city: the one place that decides it.
 * The first question tries a WebGL context on a canvas of its own and gives it
 * back at once; the answer is kept. A city whose context is lost later, or
 * that cannot make one after all, says so with `loseWebGL`, and every page
 * that asked hears it. When the browser gives a lost context back, the answer
 * is forgotten and every page asks again. */

import { useSyncExternalStore } from "react";

let known: boolean | null = null;
const listeners = new Set<() => void>();

function probe(): boolean {
  try {
    const canvas = document.createElement("canvas");
    const gl = (canvas.getContext("webgl") ??
      canvas.getContext("experimental-webgl")) as WebGLRenderingContext | null;
    if (!gl) return false;
    // The probe's context is not needed: give it back to the browser.
    if (typeof gl.getExtension === "function") gl.getExtension("WEBGL_lose_context")?.loseContext();
    return true;
  } catch {
    return false;
  }
}

/** Whether WebGL can be used, asked once and then remembered. */
export function webglAvailable(): boolean {
  if (known === null) known = probe();
  return known;
}

function tell() {
  for (const listener of [...listeners]) listener();
}

/** WebGL failed or was lost: the city cannot be drawn until the browser gives
 * the lost context of `canvas` back, if it does. */
export function loseWebGL(canvas?: HTMLCanvasElement): void {
  canvas?.addEventListener("webglcontextrestored", restoreWebGL, { once: true });
  if (known === false) return;
  known = false;
  tell();
}

/** The browser gave a lost context back: WebGL may be used again. */
export function restoreWebGL(): void {
  if (known !== false) return;
  known = null;
  tell();
}

/** Forgets the answer, so the next question tries again. For tests, which
 * give the browser WebGL or take it away between cases. */
export function forgetWebGL(): void {
  known = null;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Whether WebGL can be used, and a new render once it is lost. */
export function useWebGL(): boolean {
  return useSyncExternalStore(subscribe, webglAvailable, () => true);
}
