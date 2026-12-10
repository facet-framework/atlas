import type { YamlValue } from "./yaml";
import { loadCorpus } from "./corpus";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseYaml } from "./yaml";
import {
  extensionConfig,
  readExtensionConfig,
  extensionPath,
  mergeRecordExtension,
  recordText,
} from "./record-extensions";
import { withDeclarations } from "../reader/record-extras";
import { derive } from "../derive";
import { contentFacts } from "../reader/derive-contents";
import { featureViews, recordOf, roleSurfaces } from "../reader/derive-reader";

const facetrc = `schema_version: '0.1'
records: docs/facets
extensions:
  media: [media, contract.scenarios.media]
  knowledge: [knowledge]
  defects: [defects]
`;

const PATH = "docs/facets/features/tasks/create/quick-add.yaml";
const index = `records:\n  - ${PATH}\n`;

const head = `schema_version: '0.1'
id: tasks/create/quick-add
lifecycle: active
intent:
  summary: Add a task in one line.
`;

const scenarios = (media: boolean) => `contract:
  scenarios:
    - id: add-task
      statement: Given a list When I type a line Then a task appears
${media ? "      media: add-task.mp4\n" : ""}    - id: empty-line
      statement: Given a list When I submit an empty line Then nothing is added
`;

const knowledge = `knowledge:
  discoverability:
    question: Where do I add a task?
    answer: In the field at the top of every list.
`;

const defects = `defects:
  fixes:
    - commit: a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1
      date: '2026-03-02'
      files: [src/quick_add.ts]
      subject: 'fix: keep the cursor'
      recorded_by: git-history
    - commit: b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2
      date: '2026-02-01'
      files: [src/quick_add.ts]
      subject: 'fix: reformat'
  excluded:
    - commit: b2b2b2b
      reason: formatting only
`;

const inlineRecord = head + scenarios(true) + knowledge + defects;
const mainRecord = head + scenarios(false);
const knowledgeExtension = `schema_version: "0.1"\nextends: tasks/create/quick-add\n${knowledge}`;
const defectsExtension = `schema_version: "0.1"\nextends: tasks/create/quick-add\n${defects}`;
const mediaExtension = `schema_version: "0.1"
extends: tasks/create/quick-add
contract:
  scenarios:
    - id: add-task
      media: add-task.mp4
`;

const inline = () => loadCorpus({ facetrc, index, records: { [PATH]: inlineRecord } });
const split = () =>
  loadCorpus({
    facetrc,
    index,
    records: { [PATH]: mainRecord },
    recordExtensions: {
      [PATH]: { media: mediaExtension, knowledge: knowledgeExtension, defects: defectsExtension },
    },
  });

describe("A record split into extensions reads like the inline record", () => {
  it("merges knowledge, scenario media and defects into the same document", () => {
    const a = inline().byId["tasks/create/quick-add"];
    const b = split().byId["tasks/create/quick-add"];
    expect(b.doc).toEqual(a.doc);
    expect(b.knowledge).toEqual(a.knowledge);
    expect(b.knowledge.length).toBeGreaterThan(0);
    expect(b.defects).toEqual(a.defects);
    expect(b.scenarios.map((s) => s.id)).toEqual(a.scenarios.map((s) => s.id));
  });

  it("shows scenario media merged by scenario id, and none on the other scenario", () => {
    const model = split();
    const details = withDeclarations(model, recordOf(model, "tasks/create/quick-add")!);
    const media = Object.fromEntries(details.scenarios.map((s) => [s.id, s.media?.src ?? null]));
    expect(media["add-task"]).toContain("path=add-task.mp4");
    expect(media["empty-line"]).toBeNull();
  });

  it("shows the fixes view from a defects extension, without the excluded commit", () => {
    const model = split();
    const record = model.byId["tasks/create/quick-add"];
    expect(record.defects.present).toBe(true);
    expect(record.defects.fixes.map((f) => f.commit)).toEqual([
      "a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1",
    ]);
    expect(contentFacts(model, derive(model)).fixes).toBe(1);
  });

  it("keeps the main record verbatim and names every extension file in its raw view", () => {
    const model = split();
    const record = model.byId["tasks/create/quick-add"];
    expect(record.raw).toBe(mainRecord);
    expect(record.extensions.map((e) => e.path)).toEqual([
      "docs/facets/features/tasks/create/quick-add.defects.yaml",
      "docs/facets/features/tasks/create/quick-add.knowledge.yaml",
      "docs/facets/features/tasks/create/quick-add.media.yaml",
    ]);
    const details = recordOf(model, "tasks/create/quick-add")!;
    expect(details.sourcePath).toBe(PATH);
    expect(details.extensionPaths).toEqual(record.extensions.map((e) => e.path));
    expect(details.yaml).toContain("# docs/facets/features/tasks/create/quick-add.knowledge.yaml");
    expect(details.yaml).toContain("In the field at the top of every list.");
  });

  it("leaves a record without extensions exactly as before", () => {
    const record = inline().byId["tasks/create/quick-add"];
    expect(record.extensions).toEqual([]);
    expect(recordOf(inline(), "tasks/create/quick-add")!.yaml).toBe(inlineRecord);
    expect(recordOf(inline(), "tasks/create/quick-add")!.extensionPaths).toBeUndefined();
  });

  it("reports a broken extension under its own path and still loads the record", () => {
    const model = loadCorpus({
      facetrc,
      index,
      records: { [PATH]: mainRecord },
      recordExtensions: { [PATH]: { knowledge: "knowledge: [unclosed\n" } },
    });
    expect(model.byId["tasks/create/quick-add"]).toBeDefined();
    expect(model.corpusErrors.map((e) => e.path)).toEqual([
      "docs/facets/features/tasks/create/quick-add.knowledge.yaml",
    ]);
  });
});

describe("The .facetrc configuration decides what an extension is", () => {
  it("lets a registry entry replace the project's extensions, never merge with them", () => {
    const rc = {
      extensions: { media: ["media"], knowledge: ["knowledge"] },
      registries: { web: { extensions: { notes: ["knowledge"] } }, api: { records: "docs/api" } },
    };
    expect(extensionConfig(rc, "web")).toEqual({ notes: ["knowledge"] });
    expect(extensionConfig(rc, "api")).toEqual({ media: ["media"], knowledge: ["knowledge"] });
    expect(extensionConfig({}, undefined)).toEqual({});
  });

  it("merges by the registry entry's suffixes when the scan names that registry", () => {
    const model = loadCorpus({
      facetrc: `${facetrc}registries:\n  web:\n    extensions:\n      notes: [knowledge]\n`,
      index,
      records: { [PATH]: mainRecord },
      recordExtensions: { [PATH]: { notes: knowledgeExtension, defects: defectsExtension } },
      scan: { registry: "web" },
    });
    const record = model.byId["tasks/create/quick-add"];
    expect(record.knowledge.length).toBeGreaterThan(0);
    expect(record.defects.present).toBe(false);
    expect(model.corpusErrors.map((e) => e.path)).toEqual([
      "docs/facets/features/tasks/create/quick-add.defects.yaml",
    ]);
  });

  it("ignores a field that is not configured for its extension", () => {
    const model = loadCorpus({
      facetrc: "schema_version: '0.1'\nextensions:\n  knowledge: [knowledge]\n",
      index,
      records: { [PATH]: mainRecord },
      recordExtensions: {
        [PATH]: {
          knowledge: knowledgeExtension.replace("knowledge:", "defects:\n  fixes: []\nknowledge:"),
        },
      },
    });
    const record = model.byId["tasks/create/quick-add"];
    expect(record.knowledge.length).toBeGreaterThan(0);
    expect(record.defects.present).toBe(false);
    expect(record.doc.defects).toBeUndefined();
  });

  it("reports a dotted file with an undeclared suffix and loads no record from it", () => {
    const notes = "docs/facets/features/tasks/create/quick-add.notes.yaml";
    const model = loadCorpus({
      facetrc,
      index,
      records: { [PATH]: mainRecord },
      recordExtensionErrors: [
        { path: notes, message: 'not a record: the extension suffix "notes" is not declared' },
      ],
    });
    expect(model.recs).toHaveLength(1);
    expect(model.corpusErrors.map((e) => e.path)).toEqual([notes]);
  });

  it("uses each workspace product's own configuration", () => {
    const path = `one/${PATH}`;
    const model = loadCorpus({
      facetrc: "schema_version: '0.1'\n",
      index: `records:\n  - ${path}\n`,
      records: { [path]: mainRecord },
      recordExtensions: { [path]: { knowledge: knowledgeExtension } },
      workspace: { products: [{ name: "one", extensions: { knowledge: ["knowledge"] } }] },
    });
    expect(model.byId["tasks/create/quick-add"].knowledge.length).toBeGreaterThan(0);
  });
});

describe("Defects come from the record again", () => {
  it("shows no zero when no record keeps a defects register", () => {
    const model = loadCorpus({ facetrc, index, records: { [PATH]: mainRecord } });
    const record = model.byId["tasks/create/quick-add"];
    expect(record.defects.present).toBe(false);
    const derived = derive(model);
    expect(featureViews(model, derived)[0].fixCount).toBeNull();
    expect(contentFacts(model, derived).fixes).toBeNull();
    expect(roleSurfaces(derived, []).fixes).toBeNull();
  });

  it("counts an empty register as measured zero", () => {
    const model = loadCorpus({
      facetrc,
      index,
      records: { [PATH]: mainRecord + "defects:\n  fixes: []\n" },
    });
    expect(model.byId["tasks/create/quick-add"].defects.present).toBe(true);
    expect(contentFacts(model, derive(model)).fixes).toBe(0);
    expect(roleSurfaces(derive(model), []).fixes).toEqual([]);
  });
});

describe("Merging one extension document", () => {
  it("keeps the main value where a path appears in both", () => {
    const doc = {
      knowledge: "main",
      contract: { scenarios: [{ id: "a", media: "main.mp4" }] },
    };
    mergeRecordExtension(
      doc,
      {
        extends: "x",
        schema_version: "0.1",
        knowledge: "extension",
        media: "cover.png",
        contract: {
          scenarios: [
            { id: "a", media: "ext.mp4" },
            { id: "unknown", media: "x" },
          ],
        },
      },
      ["knowledge", "media", "contract.scenarios.media"],
    );
    expect(doc).toEqual({
      knowledge: "main",
      media: "cover.png",
      contract: { scenarios: [{ id: "a", media: "main.mp4" }] },
    });
  });

  it("ignores a field the configuration does not assign to the extension", () => {
    const doc: Record<string, YamlValue> = {
      contract: { scenarios: [{ id: "a" }] },
    };
    mergeRecordExtension(
      doc,
      {
        knowledge: "extension",
        authorship: "not configured",
        contract: { scenarios: [{ id: "a", media: "a.mp4", statement: "not configured" }] },
      },
      ["knowledge", "contract.scenarios.media"],
    );
    expect(doc).toEqual({
      knowledge: "extension",
      contract: { scenarios: [{ id: "a", media: "a.mp4" }] },
    });
  });

  it("derives the extension file beside the main record", () => {
    expect(extensionPath("docs/facets/features/a/b/c.yaml", "media")).toBe(
      "docs/facets/features/a/b/c.media.yaml",
    );
    expect(recordText("a.yaml", "id: a", [])).toBe("id: a");
  });
});

describe("Every Atlas reader reads the extension configuration alike", () => {
  type Case = {
    name: string;
    facetrc: string;
    registry: string;
    want: Record<string, string[]>;
    problems: number;
  };
  const cases = JSON.parse(
    readFileSync(join(__dirname, "../../../backend/recordext/testdata/config-cases.json"), "utf8"),
  ) as Case[];
  it.each(cases.map((c) => [c.name, c] as const))("%s", (_name, c) => {
    const rc = (parseYaml(c.facetrc) ?? {}) as Record<string, YamlValue>;
    const read = readExtensionConfig(rc, c.registry || undefined);
    expect(read.config).toEqual(c.want);
    expect(read.problems).toHaveLength(c.problems);
  });

  it("reports a malformed entry on .facetrc.yaml and keeps loading with the valid suffixes", () => {
    const model = loadCorpus({
      facetrc: "schema_version: '0.1'\nextensions:\n  media: media\n  knowledge: [knowledge]\n",
      index,
      records: { [PATH]: mainRecord },
      recordExtensions: { [PATH]: { knowledge: knowledgeExtension } },
    });
    expect(model.byId["tasks/create/quick-add"].knowledge.length).toBeGreaterThan(0);
    expect(model.corpusErrors.map((e) => e.path)).toEqual([".facetrc.yaml"]);
  });
});

describe("What an extension does wrong is reported, not merged silently", () => {
  const load = (main: string, knowledgeText: string, media = mediaExtension) =>
    loadCorpus({
      facetrc,
      index,
      records: { [PATH]: main },
      recordExtensions: { [PATH]: { knowledge: knowledgeText, media } },
    });
  const messages = (model: ReturnType<typeof loadCorpus>) =>
    model.corpusErrors.map((e) => `${e.path}: ${e.message}`);

  it("reports a configured path the main record carries too", () => {
    const model = load(
      mainRecord + "knowledge:\n  owner_notes:\n    question: q\n",
      knowledgeExtension,
    );
    expect(messages(model)).toEqual([
      `docs/facets/features/tasks/create/quick-add.knowledge.yaml: knowledge is configured into the "knowledge" extension but the main record carries it too`,
    ]);
    expect(model.byId["tasks/create/quick-add"].doc.knowledge).toEqual({
      owner_notes: { question: "q" },
    });
  });

  it("reports a field the configuration does not assign to the extension", () => {
    const model = load(mainRecord, knowledgeExtension + "lifecycle: retired\n");
    expect(messages(model)).toEqual([
      `docs/facets/features/tasks/create/quick-add.knowledge.yaml: lifecycle is not configured for the "knowledge" extension and is ignored`,
    ]);
    expect(model.byId["tasks/create/quick-add"].doc.lifecycle).toBe("active");
  });

  it("reports an extension scenario the main record does not declare", () => {
    const model = load(
      mainRecord,
      knowledgeExtension,
      mediaExtension + "    - id: gone\n      media: gone.mp4\n",
    );
    expect(messages(model)).toEqual([
      "docs/facets/features/tasks/create/quick-add.media.yaml: scenario gone is not declared in the main record",
    ]);
  });

  it("takes a workspace product's configuration by its longest matching name", () => {
    const path = `web/admin/${PATH}`;
    const model = loadCorpus({
      facetrc: "schema_version: '0.1'\n",
      index: `records:\n  - ${path}\n`,
      records: { [path]: mainRecord },
      recordExtensions: { [path]: { knowledge: knowledgeExtension } },
      workspace: {
        products: [
          { name: "web", extensions: {} },
          { name: "web/admin", extensions: { knowledge: ["knowledge"] } },
        ],
      },
    });
    expect(model.byId["tasks/create/quick-add"].knowledge.length).toBeGreaterThan(0);
    expect(model.corpusErrors).toEqual([]);
  });
});
