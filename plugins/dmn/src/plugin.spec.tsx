import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import * as React from "react";
import de from "./assets/locales/de.js";
import en from "./assets/locales/en.js";
import { renderReport } from "./assets/view.js";
import dmn from "./plugin.js";
import { inEnglish, inGerman } from "../../shared/language.spec-support";

inEnglish();

it("localizes table diagnostics in English and German", async () => {
  const messages = [
    "The table has no rules yet.",
    "The table has no inputs.",
    "The input expression is empty.",
    "The table has no outputs.",
    "Table analysis supports at most 12 inputs and 1000 rules.",
    "Input expressions must be distinct FEEL names.",
  ] as const;
  const view = () =>
    renderReport(React.createElement, {
      status: "not-analyzed",
      cells: 0,
      finding_count: 0,
      sha256: "source-digest",
      reasons: ["[Legacy combined message]"],
      diagnostics: messages.map((message, i) => ({
        code: `DMN-E0${19 + i}`,
        line: i + 2,
        message,
      })),
      findings: [],
      cases: [],
    });
  const { rerender } = render(view());
  const shown = () =>
    screen.getAllByRole("status").map((node) => node.firstChild?.textContent);
  expect(shown()).toEqual(messages);
  expect(screen.getByText("DMN-E019 · Line 2")).toBeInTheDocument();
  expect(screen.queryByText(/\[Legacy/)).toBeNull();
  await inGerman(() => {
    rerender(view());
    expect(shown()).toEqual(messages.map((message) => de[message]));
    expect(
      screen.getByText(
        `DMN-E019 · ${de["Line {line}"].replace("{line}", "2")}`,
      ),
    ).toBeInTheDocument();
  });
});

it("opens a model, renders its table and requests concrete candidates", async () => {
  type Renderer = (ctx: {
    state: string;
    setState: (s: string) => void;
  }) => React.ReactNode;
  let renderer: Renderer = () => null;
  const call = jest.fn(async (tool: string) => ({
    ok: true,
    result:
      tool === "repo.list"
        ? {
            dir: "models/pricing",
            files: [{ path: "prices.dmn" }, { path: "other.dmn" }],
          }
        : tool === "repo.read"
          ? { body: "<model/>" }
          : tool === "dmn.inspect"
            ? {
                decisions: [
                  { id: "draft", name: "Draft" },
                  {
                    id: "discount",
                    name: "Discount",
                    table: {
                      hit_policy: "UNIQUE",
                      inputs: [
                        {
                          expression: { text: "amount" },
                          values: { text: "[0..200]" },
                        },
                      ],
                      outputs: [{ name: "discount" }],
                      rules: [
                        {
                          id: "r1",
                          inputs: [{ text: "< 100" }],
                          outputs: [{ text: "5" }],
                        },
                      ],
                    },
                  },
                ],
              }
            : {
                status: "analyzed",
                cells: 5,
                finding_count: 1,
                sha256: "source-digest",
                reasons: [],
                findings: [
                  {
                    kind: "gap",
                    message: "Missing boundary",
                    inputs: { amount: 100 },
                  },
                ],
                cases: [],
              },
  }));
  const record = {
    id: "shop/cart/discount",
    doc: {
      contract: {
        business_rules: [
          {
            model: "models/pricing/prices.dmn",
            element: "discount",
            scenarios: ["small"],
          },
        ],
        scenarios: [{ id: "small", pre_state: { amount: 50 } }],
      },
    },
  };
  dmn({
    ui: { h: React.createElement, react: React },
    areas: {
      register: (_id: string, r: Renderer) => {
        renderer = r;
      },
    },
    bus: { call },
    data: { v: { M: [{ rec: record }] } },
  });
  function Host() {
    const [state, setState] = React.useState("");
    return renderer({ state, setState });
  }
  render(<Host />);
  expect(
    await screen.findByRole("heading", { name: "Discount" }),
  ).toBeInTheDocument();
  expect(screen.getByRole("option", { name: "prices.dmn" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  expect(call).toHaveBeenCalledWith("repo.read", {
    dir: "models/pricing",
    path: "prices.dmn",
  });
  expect(screen.getByRole("cell", { name: "< 100" })).toBeInTheDocument();
  fireEvent.click(
    screen.getByRole("button", { name: "Find scenario candidates" }),
  );
  expect(await screen.findByText("Missing boundary")).toBeInTheDocument();
  expect(screen.getByText(/"amount": 100/)).toBeInTheDocument();
  await waitFor(() =>
    expect(call).toHaveBeenCalledWith("dmn.analyze", {
      xml: "<model/>",
      decision: "discount",
      cases: [{ id: "shop/cart/discount#small", inputs: { amount: 50 } }],
    }),
  );
});

it("shows expressions, named element kinds, notes and inspection diagnostics", async () => {
  const xml = `<dmn:definitions xmlns:dmn="https://www.omg.org/spec/DMN/20191111/MODEL/" id="model">
    <dmn:businessKnowledgeModel id="formula" name="Rate formula"/>
    <dmn:decisionService id="service" name="Rate service"/>
    <dmn:association><dmn:sourceRef href="#rate"/><dmn:targetRef href="#note"/></dmn:association>
    <dmn:association><dmn:sourceRef href="#input"/><dmn:targetRef href="#input-note"/></dmn:association>
  </dmn:definitions>`;
  const message =
    "Only decision tables are analyzed. This decision uses literalExpression.";
  const call = jest.fn(async (tool: string) => ({
    ok: true,
    result:
      tool === "repo.list"
        ? { dir: "rules", files: [{ path: "a.dmn" }, { path: "rates.dmn" }] }
        : tool === "repo.read"
          ? { body: xml }
          : {
              decisions: [
                {
                  id: "rate",
                  name: "Rate",
                  expression: { kind: "literalExpression", text: "amount * 2" },
                  diagnostics: [{ code: "DMN-E002", line: 7, message }],
                },
                {
                  id: "relation",
                  name: "Rates",
                  expression: { kind: "relation" },
                },
                { id: "draft", name: "Draft" },
              ],
              notes: [
                {
                  kind: "description",
                  owner: "rate",
                  text: "Source description",
                },
                {
                  kind: "textAnnotation",
                  owner: "model",
                  id: "note",
                  text: "Source annotation",
                },
                {
                  kind: "textAnnotation",
                  owner: "model",
                  id: "input-note",
                  text: "Model annotation",
                },
              ],
            },
  }));
  type Renderer = (ctx: {
    state: string;
    setState: (s: string) => void;
  }) => React.ReactNode;
  let renderer: Renderer = () => null;
  dmn({
    ui: { h: React.createElement, react: React },
    areas: {
      register: (_id: string, next: Renderer) => {
        renderer = next;
      },
    },
    bus: { call },
  });
  render(renderer({ state: "rates.dmn", setState: jest.fn() }));
  expect(await screen.findByText("amount * 2")).toHaveProperty(
    "tagName",
    "PRE",
  );
  expect(screen.getByRole("option", { name: "rates.dmn" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  expect(call).toHaveBeenCalledWith("repo.read", {
    dir: "rules",
    path: "rates.dmn",
  });
  expect(screen.getByText("Source description")).toBeVisible();
  expect(screen.getByText("Source annotation")).toBeVisible();
  expect(screen.getByRole("status")).toHaveTextContent(message);
  expect(screen.getByText("DMN-E002 · Line 7")).toBeVisible();
  const picker = screen.getByRole("combobox", { name: "Decision" });
  for (const [name, content] of [
    ["Rates", en["This decision uses {kind}."].replace("{kind}", "relation")],
    ["Draft", en["This decision has no logic."]],
    ["Rate formula", en["This element is a business knowledge model."]],
    ["Rate service", en["This element is a decision service."]],
  ]) {
    fireEvent.change(picker, {
      target: {
        value: screen.getByRole<HTMLOptionElement>("option", { name }).value,
      },
    });
    expect(screen.getByText(content)).toBeVisible();
    expect(screen.queryByText("Source annotation")).toBeNull();
    expect(screen.getByText("Model annotation")).toBeVisible();
  }
  expect(screen.queryByText("Source description")).toBeNull();
  expect(
    screen.queryByRole("button", { name: "Find scenario candidates" }),
  ).toBeNull();
});

it("renders the shared empty state when no models exist", async () => {
  let renderer: (ctx: {
    state: string;
    setState: (value: string) => void;
  }) => React.ReactNode = () => null;
  dmn({
    ui: { h: React.createElement, react: React },
    areas: {
      register: (
        _id: string,
        next: (ctx: {
          state: string;
          setState: (value: string) => void;
        }) => React.ReactNode,
      ) => {
        renderer = next;
      },
    },
    bus: { call: jest.fn(async () => ({ ok: true, result: { files: [] } })) },
    data: { v: { M: [] } },
  });
  render(renderer({ state: "", setState: jest.fn() }));
  expect(await screen.findByTestId("dmn-empty")).toHaveTextContent(
    "No DMN models",
  );
  expect(screen.getByRole("heading", { name: "DMN" })).toBeInTheDocument();
  expect(screen.queryByRole("listbox", { name: "Model" })).toBeNull();
});

it("opens the first readable model and keeps an unreadable one's error for when it is picked", async () => {
  type Renderer = (ctx: {
    state: string;
    setState: (s: string) => void;
  }) => React.ReactNode;
  let renderer: Renderer = () => null;
  const call = jest.fn(
    async (tool: string, args: { path?: string; xml?: string }) => {
      if (tool === "repo.list")
        return {
          ok: true,
          result: {
            dir: "rules",
            files: [{ path: "old.dmn" }, { path: "new.dmn" }],
          },
        };
      if (tool === "repo.read")
        return { ok: true, result: { body: `<${args.path}/>` } };
      if (args.xml === "<old.dmn/>")
        return {
          ok: false,
          error: "Expected DMN 1.2, 1.3, 1.4 or 1.5 definitions.",
        };
      return {
        ok: true,
        result: {
          decisions: [
            {
              id: "rate",
              name: "Rate",
              expression: { kind: "literalExpression", text: "amount * 2" },
            },
          ],
        },
      };
    },
  );
  dmn({
    ui: { h: React.createElement, react: React },
    areas: {
      register: (_id: string, r: Renderer) => {
        renderer = r;
      },
    },
    bus: { call },
    data: { v: { M: [] } },
  });
  function Host() {
    const [state, setState] = React.useState("");
    return renderer({ state, setState });
  }
  render(<Host />);
  expect(await screen.findByRole("heading", { name: "Rate" })).toBeVisible();
  expect(screen.getByRole("option", { name: "new.dmn" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  expect(screen.queryByRole("alert")).toBeNull();
  expect(
    screen.queryByRole("button", { name: "Find scenario candidates" }),
  ).toBeNull();
  fireEvent.click(screen.getByRole("option", { name: "old.dmn" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Expected DMN 1.2, 1.3, 1.4 or 1.5 definitions.",
  );
});

describe("the decision a process links and where the models are maintained", () => {
  type Renderer = (ctx: {
    state: string;
    setState: (s: string) => void;
  }) => React.ReactNode;

  function mount(maintenance: unknown, start = "") {
    let renderer: Renderer = () => null;
    const call = jest.fn(async (tool: string) => ({
      ok: true,
      result:
        tool === "repo.list"
          ? {
              dir: "rules",
              files: [{ path: "a.dmn" }, { path: "invoice.dmn" }],
              ...(maintenance ? { maintenance } : {}),
            }
          : tool === "repo.read"
            ? { body: "<model/>" }
            : {
                decisions: [
                  {
                    id: "first",
                    name: "First",
                    expression: { kind: "literalExpression", text: "1" },
                  },
                  {
                    id: "classify",
                    name: "Classify",
                    expression: { kind: "literalExpression", text: "2" },
                  },
                ],
              },
    }));
    dmn({
      ui: { h: React.createElement, react: React },
      areas: {
        register: (_id: string, r: Renderer) => {
          renderer = r;
        },
      },
      bus: { call },
      data: { v: { M: [] } },
    });
    function Host() {
      const [state, setState] = React.useState(start);
      return renderer({ state, setState });
    }
    render(<Host />);
    return call;
  }

  it("opens the model and the decision an address names", async () => {
    const call = mount(null, "invoice.dmn/-/classify");
    expect(
      await screen.findByRole("heading", { name: "Classify" }),
    ).toBeVisible();
    expect(screen.getByRole("option", { name: "invoice.dmn" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(call).toHaveBeenCalledWith("repo.read", {
      dir: "rules",
      path: "invoice.dmn",
    });
  });

  it("names the tool and links where it is kept", async () => {
    mount({
      maintained_by: "modeler",
      tool: "Camunda Modeler",
      url: "https://example.com/modeler",
    });
    const line = await screen.findByTestId("model-maintenance");
    expect(line).toHaveTextContent("Maintained in Camunda Modeler");
    expect(
      screen.getByRole("link", { name: "Camunda Modeler" }),
    ).toHaveAttribute("href", "https://example.com/modeler");
  });

  it("says the modeler without a tool", async () => {
    mount({ maintained_by: "modeler" });
    expect(await screen.findByTestId("model-maintenance")).toHaveTextContent(
      /^Maintained in the modeler$/,
    );
  });

  it("says the records keep the models, in German too", async () => {
    await inGerman(async () => {
      mount({ maintained_by: "registry", tool: "ignored" });
      expect(await screen.findByTestId("model-maintenance")).toHaveTextContent(
        de["Maintained with the records"],
      );
      expect(de["Maintained with the records"]).not.toBe(
        "Maintained with the records",
      );
    });
  });

  it("says nothing when the project does not say", async () => {
    mount(null);
    expect(await screen.findByRole("heading", { name: "First" })).toBeVisible();
    expect(screen.queryByTestId("model-maintenance")).toBeNull();
  });
});
