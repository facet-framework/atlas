import { word, control, action } from "./assets/presentation.js";
import {
  addDisplayMetadata,
  listModels,
  readModel,
  request,
  casesFor,
  splitPlace,
} from "./assets/data.js";
import { renderDecision, renderReport } from "./assets/view.js";
import { Button, EmptyState, Field } from "@facet-tools/ui";
import { PluginHead } from "../../../frontend/src/plugin/components";
// @facet: customization/documents/dmn-analysis
// @facet-role: primary
export default function dmn(atlas) {
  const { h, react: React } = atlas.ui;
  function Page({ state, setState }) {
    const [listing, setListing] = React.useState(null);
    const [loaded, setLoaded] = React.useState(null);
    const [report, setReport] = React.useState(null);
    const [error, setError] = React.useState("");
    const [busy, setBusy] = React.useState(false);
    const generation = React.useRef(0);
    const files = listing?.files;
    const directory = listing?.directory;
    const place = splitPlace(state);
    const chosen = place.model;
    // Without a chosen model, open the first one that reads; an unreadable
    // file still shows its error once it is picked.
    const [fallback, setFallback] = React.useState(0);
    const path = chosen || files?.[fallback]?.path;
    const [decisionIndex, setDecisionIndex] = React.useState(0);
    const selected = loaded?.model.decisions[decisionIndex];
    React.useEffect(() => {
      let alive = true;
      listModels(atlas.bus.call).then(
        (f) => {
          if (alive) setListing(f);
        },
        (e) => {
          if (alive) setError(e.message);
        },
      );
      return () => {
        alive = false;
      };
    }, []);
    React.useEffect(() => {
      let alive = true;
      generation.current++;
      setLoaded(null);
      setReport(null);
      setError("");
      setBusy(false);
      if (path && directory)
        readModel(atlas.bus.call, directory, path)
          .then(({ model, xml }) => {
            if (!alive) return;
            const display = addDisplayMetadata(model, xml);
            const named = place.decision
              ? display.decisions.findIndex((d) => d.id === place.decision)
              : -1;
            const firstWithContent = display.decisions.findIndex(
              (d) => d.table || d.expression || d.kind,
            );
            setDecisionIndex(
              named >= 0 ? named : Math.max(0, firstWithContent),
            );
            setLoaded({ model: display, xml });
          })
          .catch((e) => {
            if (!alive) return;
            if (!chosen && fallback + 1 < files.length)
              setFallback(fallback + 1);
            else setError(e.message);
          });
      return () => {
        alive = false;
        generation.current++;
      };
    }, [directory, path, place.decision]);
    async function analyze() {
      const decision = selected.id;
      const current = ++generation.current;
      setBusy(true);
      setError("");
      setReport(null);
      try {
        const records = atlas.data.v.M.map((f) => f.rec).filter(Boolean);
        const result = await request(atlas.bus.call, "dmn.analyze", {
          xml: loaded.xml,
          decision,
          cases: casesFor(records, `${directory}/${path}`, decision),
        });
        if (current === generation.current) setReport(result);
      } catch (e) {
        if (current === generation.current) setError(e.message);
      } finally {
        if (current === generation.current) setBusy(false);
      }
    }
    return h(
      "div",
      {
        className: "t-page",
        style: {
          maxWidth: "100%",
          minWidth: 0,
          color: "var(--t-fg-default, inherit)",
          display: "grid",
          gap: 20,
        },
      },
      h(PluginHead, {
        icon: "flow",
        title: "DMN",
        meta: maintainedIn(h, listing?.maintenance),
      }),
      files?.length
        ? h(Field, { label: word("Model") }, (id) =>
            h(
              "div",
              { id, className: "t-row t-row--wrap", role: "listbox" },
              ...(files || []).map((f) =>
                h(
                  Button,
                  {
                    key: f.path,
                    type: "button",
                    variant: path === f.path ? "primary" : "quiet",
                    role: "option",
                    "aria-selected": path === f.path,
                    onClick: () => setState(f.path),
                  },
                  f.path,
                ),
              ),
            ),
          )
        : null,
      files?.length === 0 &&
        !error &&
        h(
          "div",
          { "data-testid": "dmn-empty" },
          h(EmptyState, {
            icon: "flow",
            title: word("No DMN models"),
          }),
        ),
      error && h("p", { role: "alert" }, error),
      loaded?.model.decisions.length > 0 &&
        h(
          "label",
          null,
          word("Decision") + " ",
          h(
            "select",
            {
              style: control,
              value: decisionIndex,
              onChange: (e) => {
                generation.current++;
                setDecisionIndex(Number(e.target.value));
                setReport(null);
                setError("");
                setBusy(false);
              },
            },
            ...loaded.model.decisions.map((d, i) =>
              h(
                "option",
                { key: i, value: i },
                d.name || d.id || word("Unnamed decision"),
              ),
            ),
          ),
        ),
      loaded && renderDecision(h, selected, loaded.model.notes, !report),
      selected?.table &&
        h(
          "button",
          {
            style: action,
            type: "button",
            disabled: busy || !selected.id,
            onClick: analyze,
          },
          word(busy ? "Analyzing…" : "Find scenario candidates"),
        ),
      renderReport(h, report),
    );
  }
  // Where the models are maintained, in one quiet line; nothing when the
  // project does not say.
  function maintainedIn(h, m) {
    if (!m) return null;
    const link = (text) =>
      m.url
        ? h(
            "a",
            { href: m.url, target: "_blank", rel: "noreferrer noopener" },
            text,
          )
        : text;
    if (m.maintainedBy === "registry")
      return h(
        "span",
        { "data-testid": "model-maintenance" },
        word("Maintained with the records"),
      );
    if (!m.tool)
      return h(
        "span",
        { "data-testid": "model-maintenance" },
        link(word("Maintained in the modeler")),
      );
    return h(
      "span",
      { "data-testid": "model-maintenance" },
      word("Maintained in") + " ",
      link(m.tool),
    );
  }
  atlas.areas.register("dmn", (ctx) => h(Page, ctx), {
    initial: (arg) => arg || "",
    place: (state) => state,
  });
}
