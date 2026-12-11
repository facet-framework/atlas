/** The reader's layout choice: one key, a safe default, and every listener told. */

import { renderHook, act } from "@testing-library/react";
import {
  DEFAULT_THEME,
  THEME_STORAGE_KEY,
  readTheme,
  useTheme,
  writeTheme,
} from "./model";

function memoryStore(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    data,
  };
}

beforeEach(() => window.localStorage.clear());

it("starts in the Book when nothing or something unknown is stored", () => {
  expect(DEFAULT_THEME).toBe("book");
  expect(readTheme(memoryStore())).toBe("book");
  expect(readTheme(memoryStore({ [THEME_STORAGE_KEY]: "folio" }))).toBe("book");
  expect(readTheme(null)).toBe("book");
});

it("keeps the choice under one key and reads it back", () => {
  const store = memoryStore();
  writeTheme("panes", store);
  expect(store.data.get(THEME_STORAGE_KEY)).toBe("panes");
  expect(readTheme(store)).toBe("panes");
});

it("tells every open wiki when the layout changes, the settings page included", () => {
  const menu = renderHook(() => useTheme());
  const settings = renderHook(() => useTheme());
  expect(menu.result.current[0]).toBe("book");
  act(() => settings.result.current[1]("panes"));
  expect(menu.result.current[0]).toBe("panes");
  expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("panes");
});

it("follows a choice made in another tab", () => {
  const { result } = renderHook(() => useTheme());
  act(() => {
    window.localStorage.setItem(THEME_STORAGE_KEY, "panes");
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: THEME_STORAGE_KEY,
        newValue: "panes",
      }),
    );
  });
  expect(result.current[0]).toBe("panes");
});
