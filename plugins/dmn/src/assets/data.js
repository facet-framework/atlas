// @facet: customization/documents/dmn-analysis
// @facet-role: related
export async function request(call, tool, args) {
  const answer = await call(tool, args);
  if (!answer.ok)
    throw new Error(answer.denied || answer.error || "Tool failed");
  return answer.result;
}
export async function listModels(call) {
  const result = await request(call, "repo.list", {});
  return {
    directory: result.dir,
    files: result.files.filter((f) => f.path.endsWith(".dmn")),
    maintenance: maintenanceOf(result.maintenance),
  };
}

/** Where the project says its models are maintained, or null when it does not say. */
export function maintenanceOf(m) {
  if (!m || (m.maintained_by !== "modeler" && m.maintained_by !== "registry"))
    return null;
  const tool = typeof m.tool === "string" ? m.tool.trim() : "";
  const url =
    typeof m.url === "string" && /^https:\/\//.test(m.url) ? m.url : "";
  return { maintainedBy: m.maintained_by, tool, url };
}

/** The address mark between a model and a decision in it: `<model>/-/<decision>`. */
const DECISION_MARK = "/-/";

/** Splits the page's address into the model and the decision it names. */
export function splitPlace(place) {
  if (typeof place !== "string" || !place) return { model: "", decision: "" };
  const at = place.lastIndexOf(DECISION_MARK);
  if (at < 0) return { model: place, decision: "" };
  return {
    model: place.slice(0, at),
    decision: place.slice(at + DECISION_MARK.length),
  };
}
export async function readModel(call, directory, path) {
  const result = await request(call, "repo.read", { dir: directory, path });
  if (typeof result.body !== "string") throw new Error("Model text missing");
  const model = await request(call, "dmn.inspect", { xml: result.body });
  return { xml: result.body, model };
}

// Inspection owns decisions, notes and diagnostics. The source supplies
// the top-level elements and annotation links absent from that response.
export function addDisplayMetadata(model, xml) {
  const root = new globalThis.DOMParser().parseFromString(
    xml,
    "application/xml",
  ).documentElement;
  if (root.localName !== "definitions") return model;
  const children = Array.from(root.children).filter(
    (node) => node.namespaceURI === root.namespaceURI,
  );
  const supplemental = children
    .filter((node) =>
      ["businessKnowledgeModel", "decisionService"].includes(node.localName),
    )
    .map((node) => ({
      id: node.getAttribute("id"),
      name: node.getAttribute("name"),
      kind: node.localName,
    }));
  const decisions = [...model.decisions, ...supplemental];
  const decisionIDs = new Set(decisions.map(({ id }) => id));
  const associations = children
    .filter((node) => node.localName === "association")
    .map((node) =>
      ["sourceRef", "targetRef"].map((name) => {
        const href = node
          .getElementsByTagNameNS(root.namespaceURI, name)[0]
          ?.getAttribute("href");
        return href?.startsWith("#") ? href.slice(1) : undefined;
      }),
    );
  const notes = (model.notes ?? []).map((note) => ({
    ...note,
    modelWide: !note.owner || note.owner === root.getAttribute("id"),
    linkedTo: note.id
      ? associations
          .filter(([a, b]) => a && b && (a === note.id || b === note.id))
          .map(([a, b]) => (a === note.id ? b : a))
          .filter((id) => decisionIDs.has(id))
      : [],
  }));
  return { ...model, decisions, notes };
}
// Only structured inputs are eligible. No inference from scenario prose.
export function casesFor(records, path, decision) {
  const cases = [];
  for (const rec of records) {
    const contract = rec.doc?.contract;
    for (const rule of contract?.business_rules || []) {
      if (rule.model !== path || rule.element !== decision) continue;
      for (const sid of rule.scenarios || []) {
        const scenario = contract.scenarios?.find((s) => s.id === sid);
        if (!scenario) continue;
        if (scenario.examples?.length) {
          let inherited;
          scenario.examples.forEach((block, b) => {
            const columns = block.columns || inherited;
            if (!inherited && block.columns) inherited = block.columns;
            (block.rows || []).forEach((row, n) => {
              if (!columns || row.length !== columns.length) return;
              cases.push({
                id: `${rec.id}#${sid}/${b + 1}/${n + 1}`,
                inputs: Object.fromEntries(columns.map((c, i) => [c, row[i]])),
              });
            });
          });
        } else if (scenario.pre_state)
          cases.push({ id: `${rec.id}#${sid}`, inputs: scenario.pre_state });
      }
    }
  }
  return cases;
}
