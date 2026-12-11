/**
 * The reader's lists: a list keeps its kind, and an item of the other kind
 * starts a list of its own, as CommonMark reads it and the editor draws it.
 */
import { parsePage } from "./markdown";

const lists = (body: string) =>
  parsePage(body).flatMap((block) =>
    block.kind === "list"
      ? [{ ordered: block.ordered, items: block.items.length }]
      : [],
  );

it("reads numbered items after bullets as a list of their own", () => {
  expect(lists("- a\n- b\n\n1. one\n2. two\n")).toEqual([
    { ordered: false, items: 2 },
    { ordered: true, items: 2 },
  ]);
  expect(lists("1. one\n- a\n")).toEqual([
    { ordered: true, items: 1 },
    { ordered: false, items: 1 },
  ]);
});

it("keeps a list of one kind together across blank lines", () => {
  expect(lists("- a\n\n- b\n  - nested\n\n- c\n")).toEqual([
    { ordered: false, items: 3 },
  ]);
});
