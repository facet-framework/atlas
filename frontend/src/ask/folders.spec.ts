import {
  fileConversation,
  forStorage,
  MAX_CONVERSATIONS,
  MAX_FOLDER_NAME,
  MAX_FOLDERS,
  newConversation,
  NEW_FOLDER,
  restoreConversations,
  restoreFolders,
  withKnownFolders,
  type Conversation,
} from "./conversations";

describe("session folders in storage", () => {
  it("restores valid folders and drops broken ones", () => {
    expect(
      restoreFolders([
        { id: 1, name: " Work ", collapsed: true },
        { id: 1, name: "Duplicate" },
        { id: 0, name: "Zero" },
        { id: 2.5, name: "Fraction" },
        { id: 3, name: "" },
        { id: 4 },
        "broken",
        null,
      ]),
    ).toEqual([
      { id: 1, name: "Work", collapsed: true },
      { id: 3, name: NEW_FOLDER },
      { id: 4, name: NEW_FOLDER },
    ]);
    expect(restoreFolders("not a list")).toEqual([]);
  });

  it("caps the number of folders and the length of a name", () => {
    const many = Array.from({ length: MAX_FOLDERS + 5 }, (_, i) => ({
      id: i + 1,
      name: "x".repeat(MAX_FOLDER_NAME + 10),
    }));
    const restored = restoreFolders(many);
    expect(restored).toHaveLength(MAX_FOLDERS);
    expect(restored[0].name).toHaveLength(MAX_FOLDER_NAME);
  });

  it("keeps a conversation's folder through a reload and drops a broken one", () => {
    const [filed, broken] = restoreConversations([
      { ...newConversation(1), folder: 2 },
      { ...newConversation(2), folder: "2" },
    ]);
    expect(filed.folder).toBe(2);
    expect(broken).not.toHaveProperty("folder");
  });

  it("returns a conversation whose folder is gone to the history", () => {
    const list = withKnownFolders(
      [
        { ...newConversation(1), folder: 1 },
        { ...newConversation(2), folder: 9 },
      ],
      [{ id: 1, name: "Work" }],
    );
    expect(list[0].folder).toBe(1);
    expect(list[1]).not.toHaveProperty("folder");
  });

  it("files and unfiles a conversation", () => {
    const filed = fileConversation(newConversation(1), 3);
    expect(filed.folder).toBe(3);
    expect(fileConversation(filed, null)).not.toHaveProperty("folder");
  });

  it("drops conversations in the history before filed ones at the cap", () => {
    const all: Conversation[] = Array.from({ length: MAX_CONVERSATIONS + 2 }, (_, i) => ({
      ...newConversation(i + 1),
      ...(i === 0 ? { folder: 1 } : {}),
    }));
    const kept = forStorage(all).map((g) => g.id);
    expect(kept).toHaveLength(MAX_CONVERSATIONS);
    expect(kept[0]).toBe(1);
    expect(kept).not.toContain(2);
    expect(kept).not.toContain(3);
  });

  it("keeps the mark for new conversations on one folder only", () => {
    const restored = restoreFolders([
      { id: 1, name: "A", active: true },
      { id: 2, name: "B", active: true },
      { id: 3, name: "C" },
    ]);
    expect(restored.filter((f) => f.active).map((f) => f.id)).toEqual([1]);
  });
});
