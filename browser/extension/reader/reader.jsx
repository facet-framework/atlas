import { installMobileReader } from "./mobile-reader.mjs";
import React from "react";
import { LocalChatGuide } from "./local-chat-guide.jsx";
import { createRoot } from "react-dom/client";
import AtlasLive from "@atlas/reader/AtlasLive";
import "@atlas/app/globals.css";
import "@facet-tools/ui/styles.css";
import "@atlas/chrome/shell.css";
import "@atlas/screens/styles/frame.css";
import "@atlas/screens/styles/records.css";
import "@atlas/screens/styles/contents.css";
import "@atlas/screens/styles/plugins.css";
import { extension } from "../extension-api.mjs";
import { label } from "../labels.mjs";
import { startNativeScan } from "./native-scan.mjs";
import { readerConnection } from "./reader-connection.mjs";
const session = new URLSearchParams(location.search).get("session");
const port = readerConnection(extension.runtime, session);
const disposeMobile = installMobileReader(port);
let opened = false;
let nativeScan;
let latestStatus = {
  phase: "connect",
  transport: { phase: "access", done: 0, total: 0 },
};
const emitStatus = () => {
  for (const fn of listeners.get("status") || [])
    fn({ data: JSON.stringify(latestStatus) });
};
let latest,
  listeners = new Map();
const scanNotice = document.createElement("details");
scanNotice.setAttribute("role", "status");
scanNotice.style.cssText =
  "position:fixed;bottom:12px;left:12px;z-index:10000;max-width:min(32rem,90vw);max-height:30vh;overflow:auto;padding:8px 12px;border:1px solid GrayText;border-radius:8px;background:Canvas;color:CanvasText;font:13px/1.5 system-ui";
scanNotice.hidden = true;
document.body.append(scanNotice);
const emit = () => {
  if (!latest) return;
  const excluded = [...new Set(latest.corpus?.excludedSubmodules || [])];
  scanNotice.replaceChildren();
  scanNotice.hidden = excluded.length === 0;
  if (excluded.length) {
    const title = document.createElement("summary");
    title.textContent = label("ui.browser-extension-reader.reader-scan-incomplete-count-submodules", {
      count: excluded.length,
    });
    const paths = document.createElement("div");
    paths.textContent = excluded.join(", ");
    scanNotice.append(title, paths);
  }
  const type = latest.error ? "failed" : "ready";
  const data = JSON.stringify(
    latest.error ? { message: latest.error } : latest.corpus,
  );
  for (const fn of listeners.get(type) || []) fn({ data });
};
port.onMessage.addListener((message) => {
  if (
    __ATLAS_NATIVE_WASM__ &&
    message.kind === "facet-native-start" &&
    !nativeScan
  ) {
    nativeScan = startNativeScan(
      extension,
      session,
      (error) => {
        latest = { error };
        emit();
      },
      {
        onPhase: (phase) => {
          latestStatus = {
            phase: "connect",
            transport: { phase, done: 0, total: 0 },
          };
          emitStatus();
        },
        onStatus: (status) => {
          latestStatus = status;
          emitStatus();
        },
      },
    );
  }
  if (message.kind === "facet-repository-progress") {
    latestStatus = {
      phase: "connect",
      transport: {
        phase: "download",
        done: message.done,
        total: message.total,
      },
    };
    emitStatus();
  }
  if (message.kind === "facet-runtime-result") {
    latest = message;
    emit();
  }
  if (
    message.kind === "facet-route" &&
    typeof message.route === "string" &&
    location.hash.slice(1) !== message.route
  )
    location.hash = message.route;
});
const streamOptions = {
  open() {
    listeners = new Map();
    if (opened) {
      latest = null;
      latestStatus = {
        phase: "connect",
        transport: { phase: "access", done: 0, total: 0 },
      };
      nativeScan?.dispose();
      nativeScan = undefined;
      port.postMessage({ kind: "facet-reader-retry" });
    }
    opened = true;
    queueMicrotask(() => {
      emitStatus();
      emit();
    });
    return {
      addEventListener(type, fn) {
        listeners.set(type, [...(listeners.get(type) || []), fn]);
      },
      close() {
        listeners = new Map();
      },
    };
  },
};
window.addEventListener("hashchange", () =>
  port.postMessage({
    kind: "facet-reader-route",
    route: location.hash.slice(1) || "/",
  }),
);
window.addEventListener("pagehide", () => {
  nativeScan?.dispose();
  disposeMobile();
  port.disconnect();
});
createRoot(document.querySelector("#atlas")).render(
  <AtlasLive localChatGuide={(close) => <LocalChatGuide close={close} />} cacheSettingsUrl={extension.runtime.getURL("account.html") + "#cache"} streamOptions={streamOptions} addressing="hash" />,
);
