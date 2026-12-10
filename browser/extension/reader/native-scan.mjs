// The authenticated snapshot crosses only extension-owned contexts.
import { label } from "../labels.mjs";
import { SNAPSHOT_TEXT_LIMIT } from "../../repository/limits.mjs";
export function startNativeScan(
  api,
  session,
  onError,
  {
    timers = globalThis,
    WorkerClass = globalThis.Worker,
    timeoutMs = 120000,
    onPhase = () => {},
    onStatus = () => {},
    page = globalThis.location?.href,
  } = {},
) {
  let watchdog;
  let worker,
    stopped = false;
  const dispose = () => {
    stopped = true;
    timers.clearTimeout(watchdog);
    worker?.terminate();
  };
  void (async () => {
    let text = "",
      offset = 0;
    for (;;) {
      const response = await api.runtime.sendMessage({
        kind: "facet-repository-read",
        session,
        offset,
      });
      if (stopped) return;
      if (response?.error) throw new Error(response.error);
      if (
        typeof response?.chunk !== "string" ||
        response.next !== offset + response.chunk.length ||
        (!response.done && response.next <= offset)
      )
        throw new Error("Invalid repository snapshot transfer");
      text += response.chunk;
      offset = response.next;
      if (text.length > SNAPSHOT_TEXT_LIMIT)
        throw new Error("Snapshot exceeds transfer limit");
      if (response.done) break;
    }
    const input = JSON.parse(text);
    onPhase("worker");
    text = "";
    if (stopped) return;
    // Resolve against the reader's own URL: with Chromium's use_dynamic_url,
    // runtime.getURL names the dynamic host, which is cross-origin to this page.
    worker = new WorkerClass(
      page
        ? new URL("native-worker.js", page).href
        : api.runtime.getURL("native-worker.js"),
    );
    watchdog = timers.setTimeout(() => {
      if (!stopped) onError(label("ui.browser-extension-reader.native-scan-scanner-timed-out-try-again"));
      dispose();
    }, timeoutMs);
    worker.onerror = (event) => {
      if (!stopped) onError(event.message || "Browser scanner failed");
      dispose();
    };
    worker.onmessage = async ({ data }) => {
      if (stopped) return;
      if (data.kind === "facet-scan-progress") {
        onStatus(data.status);
        return;
      }
      timers.clearTimeout(watchdog);
      try {
        const result = await api.runtime.sendMessage({
          kind: "facet-runtime-result",
          session,
          ...data,
        });
        if (result?.error) throw new Error(result.error);
      } catch (error) {
        if (!stopped) onError(error.message);
      } finally {
        dispose();
      }
    };
    worker.postMessage(input);
  })().catch((error) => {
    if (!stopped) onError(error.message);
    dispose();
  });
  return { dispose };
}
