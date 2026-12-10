// Runs the bundled WASM scanner for the overlay. Chromium's background is a
// service worker without Worker, so the scan runs in an offscreen document;
// Firefox's background page starts the worker itself. Either way the snapshot
// crosses only extension-owned contexts.
// @facet: workspace/hosting/inspect-overlay
// @facet-role: related
import { ownPage } from "../extension/relay.mjs";

const CHUNK = 4 * 1024 * 1024;

function runWorker(api, input, timeoutMs) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(api.runtime.getURL("native-worker.js"));
    const timer = setTimeout(() => {
      worker.terminate();
      reject(new Error("Scanner timed out"));
    }, timeoutMs);
    worker.onerror = (event) => {
      clearTimeout(timer);
      worker.terminate();
      reject(new Error(event.message || "Browser scanner failed"));
    };
    worker.onmessage = ({ data }) => {
      if (data?.kind === "facet-scan-progress") return;
      clearTimeout(timer);
      worker.terminate();
      if (data?.error) reject(new Error(data.error));
      else resolve(data);
    };
    worker.postMessage(input);
  });
}

/**
 * A scanner for the background. Jobs run one at a time; the offscreen
 * document is closed after each job so a scan holds no memory afterwards.
 */
export function overlayScanner(api, { timeoutMs = 120000 } = {}) {
  let queue = Promise.resolve();
  const waiting = new Map();
  api.runtime.onConnect.addListener((port) => {
    if (port.name !== "facet-overlay-scan") return;
    if (!ownPage(api, port.sender?.url, "scan.html")) {
      port.disconnect();
      return;
    }
    const next = waiting.values().next().value;
    next?.(port);
  });

  async function offscreen(input) {
    const id = crypto.randomUUID();
    const connected = new Promise((resolve) => waiting.set(id, resolve));
    await api.offscreen.createDocument({
      url: "scan.html",
      reasons: ["WORKERS"],
      justification: "Scan a repository snapshot with the bundled WASM scanner",
    });
    try {
      const port = await connected;
      waiting.delete(id);
      return await new Promise((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error("Scanner timed out")),
          timeoutMs + 10000,
        );
        port.onMessage.addListener((message) => {
          clearTimeout(timer);
          if (message.error) reject(new Error(message.error));
          else resolve(message.result);
        });
        port.onDisconnect.addListener(() => {
          clearTimeout(timer);
          reject(new Error("Scanner closed before it finished"));
        });
        const text = JSON.stringify(input);
        for (let offset = 0; offset < text.length || offset === 0; offset += CHUNK)
          port.postMessage({
            kind: "chunk",
            chunk: text.slice(offset, offset + CHUNK),
            done: offset + CHUNK >= text.length,
          });
      });
    } finally {
      waiting.delete(id);
      await api.offscreen.closeDocument().catch(() => {});
    }
  }

  return function scan(input) {
    const task = queue.then(() =>
      typeof Worker === "function"
        ? runWorker(api, input, timeoutMs)
        : offscreen(input),
    );
    queue = task.catch(() => {});
    return task;
  };
}

/** The offscreen document's side: receive a snapshot, scan it, answer. */
export function serveScan(api) {
  const port = api.runtime.connect({ name: "facet-overlay-scan" });
  let text = "";
  port.onMessage.addListener(async (message) => {
    if (message.kind !== "chunk") return;
    text += message.chunk;
    if (!message.done) return;
    const input = JSON.parse(text);
    text = "";
    try {
      port.postMessage({ result: await runWorker(api, input, 120000) });
    } catch (error) {
      port.postMessage({ error: error.message });
    }
  });
}
