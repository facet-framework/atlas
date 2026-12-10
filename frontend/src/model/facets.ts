/** The seven FACET facets of a record, in schema order. */
export const FACETS = [
  "intent",
  "contract",
  "verification",
  "observation",
  "knowledge",
  "lineage",
  "anchors",
] as const;

export type Facet = (typeof FACETS)[number];

/**
 * English plain-text labels — schema jargon stays in the raw source. For the
 * active language use `facetLabel` from `@/model`.
 */
export const FACET_LABEL: Record<Facet, string> = {
  intent: "Purpose",
  contract: "Scenario",
  verification: "Test coverage",
  observation: "Operations",
  knowledge: "Knowledge",
  lineage: "Origin",
  anchors: "Entry points in code",
};

/** Test levels from `verification.*_tests`. */
export const TEST_KINDS = ["unit", "property", "integration", "e2e"] as const;

export type TestKind = (typeof TEST_KINDS)[number];

/** English test-level labels; `testKindLabel` from `@/model` follows the active language. */
export const TEST_KIND_LABEL: Record<string, string> = {
  unit: "Unit",
  property: "Property",
  integration: "Integration",
  e2e: "End-to-end",
};

/** English record-kind words; `recordKindLabel` from `@/model` follows the active language. */
export const KIND_WORD: Record<string, string> = {
  feature: "Feature",
  policy: "Policy",
  assumption: "Assumption",
  entity: "Data object",
};

/** English lifecycle words; `lifecycleLabel` from `@/model` follows the active language. */
export const LIFECYCLE_LABEL: Record<string, string> = {
  active: "active",
  planned: "planned",
  deprecated: "deprecated",
  draft: "draft",
};

/** The four states every FACET component handles. */
export type Status = "ready" | "loading" | "empty" | "error";
