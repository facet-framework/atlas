// Reads what a local facet ui serves the paired page: its repository state and
// the corpus it streams. Both reads share one deadline and one byte budget, so
// a service that streams without end can neither hold the tab nor fill its
// memory, and what reaches the background stays below the message limit.
// @facet: workspace/hosting/inspect-overlay
// @facet-role: related
import { label } from "../extension/labels.mjs";

/** How long a local read may take, the same order as the scanner's timeout. */
export const LOCAL_READ_MS = 120000;

/**
 * The most bytes a local read takes in. The page hands what it read to the
 * background as one extension message, and Chromium refuses a message above
 * 64 MiB of serialized JSON. 48 MiB keeps a quarter of that free for the
 * repository state, the message envelope and serialization differences, so a
 * read that fits the budget also fits the message.
 */
export const LOCAL_READ_BYTES = 48 * 1024 * 1024;

/**
 * The repository state and the corpus of the local facet ui on this origin.
 * `fetch` and `timers` are the page's own unless a caller supplies them.
 */
export async function readLocalFacet({
  fetch: get = (url, init) => fetch(url, init),
  language,
  timeoutMs = LOCAL_READ_MS,
  maxBytes = LOCAL_READ_BYTES,
  timers = globalThis,
} = {}) {
  const controller = new AbortController();
  const { signal } = controller;
  let failure = null;
  const stop = (error) => {
    if (failure) return;
    failure = error;
    controller.abort(error);
  };
  const timer = timers.setTimeout(
    () =>
      stop(
        new Error(
          label(
            "ui.browser-overlay.local-read-local-facet-ui-did-not-finish",
            { seconds: Math.round(timeoutMs / 1000) },
            language,
          ),
        ),
      ),
    timeoutMs,
  );
  let budget = maxBytes;

  async function open(path) {
    const response = await get(path, { credentials: "same-origin", signal });
    if (!response.ok || !response.body)
      throw new Error(
        label(
          "ui.browser-overlay.local-read-path-http-status",
          { path, status: response.status },
          language,
        ),
      );
    return response.body.getReader();
  }

  // The chunks of one response until it ends, the budget runs out or the
  // deadline passes; either limit cancels the response.
  async function* chunks(reader) {
    const cancel = () => void reader.cancel().catch(() => {});
    signal.addEventListener("abort", cancel, { once: true });
    try {
      for (;;) {
        if (signal.aborted) throw failure ?? signal.reason;
        const { value, done } = await reader.read();
        if (signal.aborted) throw failure ?? signal.reason;
        if (done) return;
        budget -= value.byteLength;
        if (budget < 0) {
          stop(
            new Error(
              label(
                "ui.browser-overlay.local-read-local-facet-ui-sent-more-than",
                { limit: Math.round(maxBytes / (1024 * 1024)) },
                language,
              ),
            ),
          );
          throw failure;
        }
        yield value;
      }
    } finally {
      signal.removeEventListener("abort", cancel);
      cancel();
    }
  }

  async function readJSON(path) {
    const reader = await open(path);
    const decoder = new TextDecoder();
    let text = "";
    for await (const chunk of chunks(reader)) text += decoder.decode(chunk, { stream: true });
    return JSON.parse(text + decoder.decode());
  }

  // facet ui streams the corpus as server-sent events; "ready" carries it.
  async function readCorpus() {
    const reader = await open("/api/corpus");
    const decoder = new TextDecoder();
    let buffer = "";
    for await (const chunk of chunks(reader)) {
      buffer += decoder.decode(chunk, { stream: true });
      let end;
      while ((end = buffer.indexOf("\n\n")) >= 0) {
        const block = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        const event = block.match(/^event: (.*)$/m)?.[1];
        const data = block
          .split("\n")
          .filter((line) => line.startsWith("data: "))
          .map((line) => line.slice(6))
          .join("\n");
        if (event === "ready") return JSON.parse(data);
        if (event === "failed")
          throw new Error(
            JSON.parse(data).message ||
              label("ui.browser-overlay.local-read-local-reader-could-not-read-its", {}, language),
          );
      }
    }
    throw new Error(
      label("ui.browser-overlay.local-read-local-reader-could-not-read-its", {}, language),
    );
  }

  try {
    const [repo, corpus] = await Promise.all([readJSON("/api/repo/state"), readCorpus()]);
    return { repo, corpus };
  } catch (error) {
    throw failure ?? error;
  } finally {
    timers.clearTimeout(timer);
    // Whatever read still runs ends with this one.
    controller.abort();
  }
}
