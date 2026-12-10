import test from "node:test";
import assert from "node:assert/strict";
import { installMobileReader } from "../extension/reader/mobile-reader.mjs";
function fixture() {
  const listeners = new Map(),
    messages = [];
  let mode;
  const root = { style: { overscrollBehaviorY: "" }, scrollTop: 0 };
  const media = { matches: true };
  const page = {
    document: { documentElement: root, scrollingElement: root },
    matchMedia: () => media,
    addEventListener: (name, fn) => listeners.set(name, fn),
    removeEventListener: (name) => listeners.delete(name),
  };
  const port = {
    onMessage: {
      addListener(fn) {
        mode = fn;
      },
    },
    postMessage: (m) => messages.push(m),
  };
  const dispose = installMobileReader(port, page);
  const target = {
    nodeType: 1,
    scrollTop: 0,
    scrollHeight: 100,
    clientHeight: 100,
    closest: () => null,
  };
  const event = (patch = {}) => ({
    target,
    preventDefault() {
      this.prevented = true;
    },
    ...patch,
  });
  return {
    listeners,
    messages,
    root,
    media,
    target,
    event,
    dispose,
    lock: () => mode({ kind: "facet-mobile-mode", locked: true }),
  };
}
test("Only upward gestures at the top of a locked mobile reader request exit", () => {
  const f = fixture();
  const wheel = () => f.listeners.get("wheel")(f.event({ deltaY: -100 }));
  wheel();
  assert.equal(f.messages.length, 0);
  f.lock();
  wheel();
  assert.equal(f.messages.length, 1);
  f.root.scrollTop = 100;
  wheel();
  assert.equal(f.messages.length, 1);
  f.root.scrollTop = 0;
  f.media.matches = false;
  wheel();
  assert.equal(f.messages.length, 1);
});
test("Nested scrolling and interactive controls do not open the navigation dialog", () => {
  const f = fixture();
  f.lock();
  f.target.scrollTop = 20;
  f.target.scrollHeight = 400;
  f.listeners.get("wheel")(f.event({ deltaY: -100 }));
  assert.equal(f.messages.length, 0);
  f.target.scrollTop = 0;
  f.target.closest = () => ({});
  f.listeners.get("wheel")(f.event({ deltaY: -100 }));
  assert.equal(f.messages.length, 0);
});
test("A downward swipe must cross the threshold and opens at most once per gesture", () => {
  const f = fixture();
  f.lock();
  f.listeners.get("touchstart")(f.event({ touches: [{ clientY: 50 }] }));
  f.listeners.get("touchmove")(f.event({ touches: [{ clientY: 80 }] }));
  assert.equal(f.messages.length, 0);
  const move = f.event({ touches: [{ clientY: 110 }] });
  f.listeners.get("touchmove")(move);
  assert.equal(f.messages.length, 1);
  assert.equal(move.prevented, true);
  f.listeners.get("touchmove")(f.event({ touches: [{ clientY: 120 }] }));
  assert.equal(f.messages.length, 1);
  f.dispose();
  assert.equal(f.listeners.size, 0);
  assert.equal(f.root.style.overscrollBehaviorY, "");
});
