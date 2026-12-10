/** Visible text states a value, label, state or available action. It must not
 * justify how the UI is drawn or why data is absent. This guard checks both
 * dictionaries for characteristic connectives; it cannot judge tone. Allowlist
 * another meaning only with that meaning documented beside the key. */

import de from "./locales/de.json";
import en from "./locales/en.json";

type Tree = { [key: string]: string | Tree };

function leaves(tree: Tree, prefix = ""): Map<string, string> {
  const out = new Map<string, string>();
  for (const [key, value] of Object.entries(tree)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === "string") out.set(path, value);
    else for (const [k, v] of leaves(value, path)) out.set(k, v);
  }
  return out;
}

const REASONING: readonly RegExp[] = [
  /\bbecause\b/i,
  /\btherefore\b/i,
  /\bhence\b/i,
  /\bthat is why\b/i,
  /\bon purpose\b/i,
  /\bnot shown\b/i,
  /\bso that\b/i,
  /, so (it|they|there|no|nothing|this|that)\b/i,
  new RegExp(String.fromCodePoint(92, 98, 119, 101, 105, 108, 92, 98), "i"),
  new RegExp(String.fromCodePoint(92, 98, 100, 101, 115, 104, 97, 108, 98, 92, 98), "i"),
  new RegExp(String.fromCodePoint(92, 98, 100, 97, 104, 101, 114, 92, 98), "i"),
  /\bdarum\b/i,
  /\bdeswegen\b/i,
  new RegExp(String.fromCodePoint(92, 98, 110, 228, 109, 108, 105, 99, 104, 92, 98), "i"),
  /\bsodass\b/i,
  new RegExp(String.fromCodePoint(92, 98, 115, 111, 32, 100, 97, 115, 115, 92, 98), "i"),
  new RegExp(String.fromCodePoint(92, 98, 100, 97, 109, 105, 116, 92, 98), "i"),
  /, also\b/i,
  new RegExp(
    String.fromCodePoint(
      92,
      98,
      115,
      116,
      101,
      104,
      116,
      32,
      40,
      101,
      115,
      124,
      115,
      105,
      101,
      124,
      101,
      114,
      41,
      32,
      104,
      105,
      101,
      114,
      32,
      110,
      105,
      99,
      104,
      116,
      92,
      98,
    ),
    "i",
  ),
  new RegExp(
    String.fromCodePoint(
      92,
      98,
      110,
      105,
      99,
      104,
      116,
      32,
      97,
      110,
      103,
      101,
      122,
      101,
      105,
      103,
      116,
      92,
      98,
    ),
    "i",
  ),
];

/** Keys whose text uses a listed word in a sense that is not a reason. */
const ALLOWED: ReadonlyMap<string, string> = new Map([
  [
    "ui.screens-records.model-where-product-do-you-start",
    String.fromCodePoint(
      8222,
      100,
      97,
      109,
      105,
      116,
      8220,
      32,
      61,
      32,
      119,
      105,
      116,
      104,
      32,
      105,
      116,
      58,
      32,
      8222,
      87,
      111,
      32,
      98,
      101,
      103,
      105,
      110,
      110,
      116,
      32,
      109,
      97,
      110,
      32,
      100,
      97,
      109,
      105,
      116,
      32,
      105,
      109,
      32,
      80,
      114,
      111,
      100,
      117,
      107,
      116,
      63,
      8220,
    ),
  ],
]);

const reasoning = (text: string) => REASONING.find((re) => re.test(text));

describe("no design prose in the Atlas dictionaries", () => {
  it("catches the sentence the owner reported, in both languages", () => {
    // The instrument first: a guard that matches nothing would pass forever.
    expect(
      reasoning(
        String.fromCodePoint(
          79,
          98,
          32,
          100,
          101,
          114,
          32,
          72,
          111,
          115,
          116,
          32,
          115,
          97,
          109,
          109,
          101,
          108,
          116,
          32,
          40,
          70,
          65,
          67,
          69,
          84,
          95,
          69,
          88,
          65,
          77,
          80,
          76,
          69,
          41,
          44,
          32,
          119,
          105,
          101,
          32,
          108,
          97,
          110,
          103,
          101,
          32,
          101,
          114,
          32,
          97,
          117,
          102,
          98,
          101,
          119,
          97,
          104,
          114,
          116,
          32,
          117,
          110,
          100,
          32,
          119,
          111,
          104,
          105,
          110,
          32,
          101,
          114,
          32,
          115,
          99,
          104,
          114,
          101,
          105,
          98,
          116,
          44,
          32,
          109,
          101,
          108,
          100,
          101,
          116,
          32,
          101,
          114,
          32,
          65,
          116,
          108,
          97,
          115,
          32,
          110,
          105,
          99,
          104,
          116,
          32,
          8212,
          32,
          100,
          101,
          115,
          104,
          97,
          108,
          98,
          32,
          115,
          116,
          101,
          104,
          116,
          32,
          101,
          115,
          32,
          104,
          105,
          101,
          114,
          32,
          110,
          105,
          99,
          104,
          116,
          46,
        ),
      ),
    ).toBeDefined();
    expect(
      reasoning(
        "Whether the host collects (FACET_EXAMPLE), how long it keeps data and where it writes are not reported to Atlas, so they are not shown here.",
      ),
    ).toBeDefined();
    expect(
      reasoning("There is no .bpmn file under docs/bpmn, so there is nothing to draw yet."),
    ).toBeDefined();
    // And it lets ordinary labels and states through.
    expect(reasoning("There is no .bpmn file under docs/bpmn.")).toBeUndefined();
    expect(reasoning("There is no .bpmn file under docs/bpmn.")).toBeUndefined();
  });

  for (const [language, tree] of [
    ["English", en],
    ["German", de],
  ] as const) {
    it(`has no ${language} text that gives a reason`, () => {
      const hits = [...leaves(tree as Tree)]
        .filter(([key, text]) => !ALLOWED.has(key) && reasoning(text))
        .map(([key, text]) => `${key}: ${text}`);
      expect(hits).toEqual([]);
    });
  }

  it("allows only keys that exist and still use the word", () => {
    const english = leaves(en as Tree);
    const german = leaves(de as Tree);
    for (const key of ALLOWED.keys()) {
      expect(english.has(key)).toBe(true);
      expect(reasoning(english.get(key)!) ?? reasoning(german.get(key) ?? "")).toBeDefined();
    }
  });
});
