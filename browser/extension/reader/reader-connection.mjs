import { label } from "../labels.mjs";
// Recover the same authorized reader session after background suspension.
export function readerConnection(runtime, session, timers = globalThis) {
  const listeners = new Set();
  let port,
    retry,
    heartbeat,
    stopped = false,
    complete = false,
    attempts = 0;
  const queued = [];
  const emit = (message) => {
    for (const listener of listeners) listener(message);
  };
  const deadline = timers.setTimeout(() => {
    if (!complete) {
      emit({
        kind: "facet-runtime-result",
        error: label("ui.browser-extension-reader.reader-connection-loading-timed-out-reload"),
      });
      disconnect();
    }
  }, 600000);
  function disconnect() {
    stopped = true;
    timers.clearTimeout(retry);
    timers.clearTimeout(heartbeat);
    timers.clearTimeout(deadline);
    const previous = port;
    port = undefined;
    previous?.disconnect();
    queued.length = 0;
  }
  function recover() {
    timers.clearTimeout(heartbeat);
    if (stopped || retry) return;
    if (attempts >= 6) {
      if (!complete)
        emit({
          kind: "facet-runtime-result",
          error: label("ui.browser-extension-reader.reader-connection-extension-cannot-reached-reload"),
        });
      return;
    }
    retry = timers.setTimeout(
      () => {
        retry = undefined;
        connect();
      },
      Math.min(250 * 2 ** attempts++, 4000),
    );
  }
  function pulse() {
    if (stopped || complete || !port) return;
    try {
      port.postMessage({ kind: "facet-reader-ping" });
    } catch {
      port = undefined;
      recover();
      return;
    }
    heartbeat = timers.setTimeout(pulse, 15000);
  }
  function connect() {
    if (stopped || port) return;
    try {
      const current = runtime.connect({ name: "atlas-reader" });
      port = current;
      current.onMessage.addListener((message) => {
        if (port !== current || stopped) return;
        if (message.kind === "facet-route") {
          attempts = 0;
          const waiting = queued.splice(0);
          const route = waiting.findLast(
            (next) => next.kind === "facet-reader-route",
          );
          if (route) message = { ...message, route: route.route };
          for (const next of waiting) current.postMessage(next);
        }
        if (message.kind === "facet-runtime-result") {
          complete = true;
          timers.clearTimeout(heartbeat);
          timers.clearTimeout(deadline);
        }
        emit(message);
      });
      current.onDisconnect.addListener(() => {
        void runtime.lastError;
        if (port !== current || stopped) return;
        port = undefined;
        timers.clearTimeout(heartbeat);
        if (!complete || queued.length) recover();
      });
      current.postMessage({ kind: "attach", session });
      if (!complete) heartbeat = timers.setTimeout(pulse, 15000);
    } catch {
      port = undefined;
      recover();
    }
  }
  connect();
  return {
    onMessage: { addListener: (listener) => listeners.add(listener) },
    postMessage(message) {
      if (stopped) return;
      if (port) {
        try {
          port.postMessage(message);
          return;
        } catch {
          port = undefined;
        }
      }
      if (queued.length === 32) queued.shift();
      queued.push(message);
      attempts = 0;
      connect();
    },
    disconnect,
  };
}
