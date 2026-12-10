import { instantiateScanner } from "./wasm-loader.mjs";
import { memoryFS } from "./memory-fs.mjs";
let running = false;
self.onmessage = async ({ data: input }) => {
  if (running) return;
  running = true;
  let log = "",
    pendingLog = "",
    lastProgress = 0,
    lastPhase;
  const started = performance.now();
  try {
    const memory = memoryFS(input, (chunk) => {
      log = (log + chunk).slice(-2000);
      pendingLog += chunk;
      let end;
      while ((end = pendingLog.indexOf("\n")) >= 0) {
        const line = pendingLog.slice(0, end);
        pendingLog = pendingLog.slice(end + 1);
        if (line.startsWith("FACET_PROGRESS ")) {
          try {
            const status = JSON.parse(line.slice(15));
            if (
              status.phase !== lastPhase ||
              performance.now() - lastProgress >= 100
            ) {
              lastProgress = performance.now();
              lastPhase = status.phase;
              self.postMessage({ kind: "facet-scan-progress", status });
            }
          } catch {
            /* A partial output line is not progress. */
          }
        }
      }
    });
    Object.assign(globalThis, {
      fs: memory.fs,
      process: memory.process,
      path: memory.path,
    });
    importScripts("wasm_exec.js");
    const go = new Go();
    go.argv = ["scanner.wasm", "/repository", "/input.json", "/corpus.json"];
    go.env = { TMPDIR: "/tmp" };
    let exitCode;
    go.exit = (code) => {
      exitCode = code;
    };
    const response = await fetch("scanner.wasm");
    const { instance } = await instantiateScanner(response, go.importObject);
    await go.run(instance);
    if (exitCode !== 0) throw new Error(`Scanner exited ${exitCode}: ${log}`);
    self.postMessage({
      corpus: JSON.parse(memory.read("/corpus.json")),
      commit: input.commit,
      timing: {
        ...input.timing,
        scanMs: Math.round(performance.now() - started),
      },
    });
  } catch (error) {
    self.postMessage({ error: error.message });
  } finally {
    self.close();
  }
};
