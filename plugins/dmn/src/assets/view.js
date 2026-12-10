import { word, panel, cell } from "./presentation.js";

const detail = { color: "var(--t-fg-muted)", fontSize: 13 };
const expressionStyle = {
  fontFamily: "var(--t-font-mono, monospace)",
  whiteSpace: "pre-wrap",
  overflowWrap: "anywhere",
};

function renderDiagnostics(h, diagnostics = []) {
  return diagnostics.map(({ code, line, message }, i) =>
    h(
      "div",
      { key: `diagnostic-${i}`, role: "status" },
      h("p", null, word(message)),
      h(
        "small",
        { style: detail },
        `${code} · ${word("Line {line}").replace("{line}", line)}`,
      ),
    ),
  );
}

// @facet: customization/documents/dmn-analysis
// @facet-role: related
export function renderReport(h, report) {
  if (!report) return null;
  return h(
    "section",
    { "aria-label": word("Analysis"), style: { display: "grid", gap: 16 } },
    h(
      "h2",
      null,
      word(report.status === "analyzed" ? "Analysis" : "Not analyzed"),
    ),
    h(
      "p",
      null,
      `${report.cells} ${word("input cells")} · ${report.finding_count} ${word("findings")}`,
    ),
    h(
      "details",
      null,
      h("summary", null, word("Source")),
      h(
        "p",
        { style: { overflowWrap: "anywhere", fontFamily: "monospace" } },
        `SHA256: ${report.sha256}`,
      ),
    ),
    ...renderDiagnostics(h, report.diagnostics),
    report.truncated &&
      h("p", { role: "status" }, word("Finding details truncated")),
    ...report.findings.map((f, i) =>
      h(
        "article",
        { key: i, style: panel },
        h("h3", { style: { marginBottom: 8 } }, word(f.kind)),
        h("p", null, f.message),
        f.rules?.length ? h("p", null, f.rules.join(", ")) : null,
        f.inputs &&
          h(
            "pre",
            {
              style: {
                whiteSpace: "pre-wrap",
                overflowWrap: "anywhere",
                background: "var(--t-bg-sunken)",
                padding: 12,
                borderRadius: 6,
                marginTop: 12,
              },
            },
            JSON.stringify(f.inputs, null, 2),
          ),
      ),
    ),
    ...report.cases
      .filter((c) => c.error)
      .map((c, i) =>
        h("p", { key: `case-${i}`, role: "status" }, `${c.id}: ${c.error}`),
      ),
  );
}
// @facet: customization/documents/dmn-analysis
// @facet-role: related
export function renderDecision(
  h,
  decision,
  notes = [],
  showDiagnostics = true,
) {
  const associatedNotes = notes.filter(
    (note) =>
      note.text &&
      ((decision && note.owner === decision.id) ||
        note.linkedTo?.includes(decision?.id) ||
        (note.modelWide && !note.linkedTo?.length)),
  );
  return h(
    "section",
    { style: panel },
    decision
      ? h("h2", null, decision.name || decision.id || word("Unnamed decision"))
      : h("p", null, word("No decisions in this model.")),
    ...associatedNotes.map((note, i) =>
      h(
        "p",
        { key: i, style: { ...detail, whiteSpace: "pre-wrap" } },
        note.text,
      ),
    ),
    decision && renderDecisionContent(h, decision),
    ...(showDiagnostics ? renderDiagnostics(h, decision?.diagnostics) : []),
  );
}

function renderDecisionContent(h, decision) {
  if (decision.table) return renderTable(h, decision.table);
  const kind = decision.kind ?? decision.expression?.kind;
  switch (kind) {
    case "literalExpression":
      return decision.expression.text
        ? h("pre", { style: expressionStyle }, decision.expression.text)
        : h("p", null, word("This decision uses a literal expression."));
    case "businessKnowledgeModel":
      return h("p", null, word("This element is a business knowledge model."));
    case "decisionService":
      return h("p", null, word("This element is a decision service."));
    case undefined:
      return h("p", null, word("This decision has no logic."));
    default:
      return h(
        "p",
        null,
        word("This decision uses {kind}.").replace("{kind}", () => kind),
      );
  }
}

function renderTable(h, table) {
  const headers = [
    word("Rule"),
    ...table.inputs.map((i) => `${i.expression.text} (${i.values.text})`),
    ...table.outputs.map((o) => o.name),
  ];
  const rows = table.rules.map((r) =>
    h(
      "tr",
      { key: r.id },
      h("th", { scope: "row", style: cell }, r.id),
      ...[...r.inputs, ...r.outputs].map((entry, i) =>
        h("td", { key: i, style: cell }, entry.text),
      ),
    ),
  );
  return h(
    "div",
    null,
    h("p", null, table.hit_policy),
    h(
      "div",
      { style: { overflowX: "auto" } },
      h(
        "table",
        { style: { width: "100%", borderCollapse: "collapse", marginTop: 12 } },
        h(
          "thead",
          null,
          h(
            "tr",
            null,
            ...headers.map((text, i) =>
              h(
                "th",
                {
                  key: i,
                  scope: "col",
                  style: { ...cell, ...detail },
                },
                text,
              ),
            ),
          ),
        ),
        h("tbody", null, ...rows),
      ),
    ),
  );
}
