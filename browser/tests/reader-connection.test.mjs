import test from "node:test";
import assert from "node:assert/strict";
import { readerConnection } from "../extension/reader/reader-connection.mjs";
function fixture() {
  const pending = new Map(),
    ports = [];
  let id = 0;
  const timers = {
    setTimeout(fn, delay) {
      pending.set(++id, { fn, delay });
      return id;
    },
    clearTimeout(id) {
      pending.delete(id);
    },
  };
  const event = () => {
    const listeners = [];
    return {
      addListener: (fn) => listeners.push(fn),
      emit: (value) => listeners.forEach((fn) => fn(value)),
    };
  };
  const runtime = {
    connect() {
      const port = {
        onMessage: event(),
        onDisconnect: event(),
        sent: [],
        postMessage(m) {
          this.sent.push(m);
        },
        disconnect() {
          this.onDisconnect.emit();
        },
      };
      ports.push(port);
      return port;
    },
  };
  const connection = readerConnection(runtime, "same-session", timers),
    received = [];
  connection.onMessage.addListener((m) => received.push(m));
  const tick = (delay) => {
    for (const [id, task] of pending)
      if (task.delay === delay) {
        pending.delete(id);
        task.fn();
        return;
      }
    throw new Error("Missing timer " + delay);
  };
  return { ports, connection, received, tick, pending };
}
test("Reader reconnects the same session and receives a replayed result after worker restart", () => {
  const f = fixture();
  f.ports[0].onMessage.emit({ kind: "facet-route", route: "/records" });
  f.ports[0].onDisconnect.emit();
  assert.equal(
    f.received.some((m) => m.error),
    false,
  );
  f.tick(250);
  assert.deepEqual(f.ports[1].sent[0], {
    kind: "attach",
    session: "same-session",
  });
  f.ports[1].onMessage.emit({
    kind: "facet-runtime-result",
    corpus: { records: 75 },
  });
  assert.equal(f.received.at(-1).corpus.records, 75);
  assert.equal(f.pending.size, 0);
  f.connection.disconnect();
});
test("Only loading readers send keepalive messages; idle readers reconnect on interaction", () => {
  const f = fixture();
  f.tick(15000);
  assert.equal(f.ports[0].sent.at(-1).kind, "facet-reader-ping");
  f.ports[0].onMessage.emit({ kind: "facet-runtime-result", corpus: {} });
  f.ports[0].onDisconnect.emit();
  assert.equal(f.pending.size, 0);
  f.connection.postMessage({ kind: "facet-reader-route", route: "/records" });
  assert.equal(f.ports.length, 2);
  f.ports[1].onMessage.emit({ kind: "facet-route", route: "/" });
  assert.deepEqual(f.ports[1].sent.at(-1), {
    kind: "facet-reader-route",
    route: "/records",
  });
  assert.equal(f.received.at(-1).route, "/records");
  f.connection.disconnect();
  assert.equal(f.pending.size, 0);
});
test("Disposed readers never reconnect or deliver stale messages", () => {
  const f = fixture();
  f.ports[0].onDisconnect.emit();
  f.connection.disconnect();
  assert.equal(f.pending.size, 0);
  f.ports[0].onMessage.emit({ kind: "facet-runtime-result", corpus: {} });
  assert.equal(f.received.length, 0);
});
test("Repeated channel failures produce a bounded actionable error", () => {
  const f = fixture();
  for (const delay of [250, 500, 1000, 2000, 4000, 4000]) {
    f.ports.at(-1).onDisconnect.emit();
    f.tick(delay);
  }
  f.ports.at(-1).onDisconnect.emit();
  assert.match(f.received.at(-1).error, /Reload the repository page/);
  f.connection.disconnect();
  assert.equal(f.pending.size, 0);
});
