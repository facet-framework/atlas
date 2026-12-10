import { EMPTY, historyStorage, load, save } from "./history";
import { forgetAllSessions } from "./chat";
import { STORAGE_KEY } from "@/state";

afterEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, "", "/");
});

it("clears the Atlas navigation history on every workspace switch", () => {
  window.history.replaceState(null, "", "/?workspace=one");
  const history = {
    places: [
      {
        path: "/record/workspace/hosting/browser-extension",
        label: "One",
        kind: "record" as const,
        at: 1,
      },
    ],
    cursor: 0,
  };
  save(historyStorage(), history);
  expect(load(historyStorage())).toEqual(history);

  window.history.replaceState(null, "", "/?workspace=two");
  expect(load(historyStorage())).toEqual(EMPTY);
  window.history.replaceState(null, "", "/?workspace=one");
  expect(load(historyStorage())).toEqual(EMPTY);
});

it("removes all stored conversations when chat persistence is turned off", () => {
  for (const key of [STORAGE_KEY, `${STORAGE_KEY}:workspace:one`, `${STORAGE_KEY}:workspace:two`]) {
    localStorage.setItem(key, JSON.stringify({ conversations: ["transcript"], other: true }));
  }
  expect(forgetAllSessions()).toBe(true);
  for (const key of [STORAGE_KEY, `${STORAGE_KEY}:workspace:one`, `${STORAGE_KEY}:workspace:two`]) {
    expect(JSON.parse(localStorage.getItem(key) ?? "{}")).toEqual({ other: true });
  }
});
