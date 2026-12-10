import { useEffect, useState, type ReactNode } from "react";
import { Button, EmptyState } from "@facet-tools/ui";
import {
  PluginHead,
  useText,
} from "../../../../frontend/src/plugin/components";
import * as views from "../views/Processes";
import { tx } from "../../../../frontend/src/i18n";
import type { BusCallResult } from "../../../../frontend/src/plugin/api";
import type { BpmnDocument } from "../model";
import {
  decisionIds,
  describeUnreadable,
  fileStem,
  linksFor,
  maintenanceOf,
  mapProcess,
  modelPath,
  processIndex,
  summarize,
  walkAt,
  walkPath,
  type DecisionIndex,
  type ElementLinks,
  type Maintenance,
  type MappedDiagram,
  type MappedProcess,
  type ProcessRecord,
  type Unreadable,
} from "./model";

type Call = (tool: string, args?: unknown) => Promise<BusCallResult>;

/** One file as the host and the sidecar answered it. */
export type LoadedFile =
  | { path: string; ok: true; process: MappedProcess }
  | { path: string; ok: false; unreadable: Unreadable };

const reason = (r: Extract<BusCallResult, { ok: false }>) =>
  "denied" in r ? r.denied : r.error;

// @facet: customization/documents/processes
// @facet-role: related
async function loadFile(call: Call, path: string): Promise<LoadedFile> {
  const read = await call("repo.read", { path });
  if (!read.ok)
    return {
      path,
      ok: false,
      unreadable: describeUnreadable(reason(read), null),
    };
  const file = read.result as
    | { body?: string; encoding?: undefined }
    | { body?: string; encoding: "base64"; body_base64: string }
    | undefined;
  const xml = file?.body ?? "";
  const args =
    file?.encoding === "base64"
      ? { path, xml_base64: file.body_base64 }
      : { path, xml };
  const drawn = await call("bpmn.diagram", args);
  if (!drawn.ok)
    return {
      path,
      ok: false,
      unreadable: describeUnreadable(reason(drawn), xml),
    };
  return {
    path,
    ok: true,
    process: mapProcess(path, drawn.result as BpmnDocument),
  };
}

/** What one read of the place answers: the files, the directory they were
 * listed from, where they are maintained and the decisions their business
 * rule tasks may call. */
export type LoadedProcesses = {
  files: LoadedFile[];
  dir?: string;
  maintenance: Maintenance | null;
  decisions: DecisionIndex;
};

/** Lists the files, then reads and draws each. Rejects only when the listing itself fails. */
export async function loadProcesses(call: Call): Promise<LoadedProcesses> {
  const listed = await call("repo.list", {});
  if (!listed.ok) throw new Error(reason(listed));
  const answer = listed.result as
    { dir?: string; files?: { path: string }[] } | undefined;
  const files = await Promise.all(
    (answer?.files ?? []).map((f) => loadFile(call, f.path)),
  );
  const calls = files.some(
    (f) =>
      f.ok &&
      f.process.diagrams.some((d) => d.diagram.shapes.some((s) => s.decision)),
  );
  return {
    files,
    dir: answer?.dir,
    maintenance: maintenanceOf(answer),
    decisions: calls ? await loadDecisions(call) : {},
  };
}

// @facet: customization/documents/processes
// @facet-role: related
/** Where each decision id is defined among the project's DMN models. A model
 * that cannot be listed or read defines nothing here: the edge to it is then
 * shown without a link, never with one that leads nowhere. */
export async function loadDecisions(call: Call): Promise<DecisionIndex> {
  const listed = await call("repo.list", { kind: "dmn" });
  if (!listed.ok) return {};
  const files =
    (listed.result as { files?: { path: string }[] } | undefined)?.files ?? [];
  const index: DecisionIndex = {};
  for (const f of files) {
    const read = await call("repo.read", { kind: "dmn", path: f.path });
    const body = read.ok ? (read.result as { body?: unknown })?.body : null;
    if (typeof body !== "string") continue;
    for (const id of decisionIds(body)) index[id] ??= f.path;
  }
  return index;
}

type Load =
  | { state: "loading" }
  | { state: "error"; reason: string }
  | { state: "ready"; loaded: LoadedProcesses };

type PlaceState = {
  view: "gallery" | "table";
  query: string;
  /** The gallery's filter: files with findings, or files records link. */
  facet: "warn" | "records" | null;
  page: number;
  diagram: string | null;
  selected: string | null;
  panel: "detail" | "walkthrough";
  zoom: number;
  outlineQuery: string;
  outline: boolean;
  findings: boolean;
  walk: number;
  choices: Record<string, string>;
};

const INITIAL: PlaceState = {
  view: "gallery",
  query: "",
  facet: null,
  page: 1,
  diagram: null,
  selected: null,
  panel: "detail",
  zoom: 100,
  outlineQuery: "",
  outline: false,
  findings: false,
  walk: 0,
  choices: {},
};

/** Per-diagram state that must not leak from one diagram or file into the next. */
const FRESH_DIAGRAM: Partial<PlaceState> = {
  selected: null,
  walk: 0,
  choices: {},
  outlineQuery: "",
  outline: false,
};

function Plain({
  title,
  body,
  tone,
  action,
}: {
  title: string;
  body?: string;
  tone?: "error";
  action?: ReactNode;
}) {
  // Every state of the place carries the page head the gallery has.
  return (
    <div
      className="t-page t-stack"
      style={{ gap: 20 }}
      data-testid="process-note"
    >
      <ProcessHead />
      <EmptyState
        icon="flow"
        title={title}
        body={body}
        tone={tone}
        action={action}
      />
    </div>
  );
}

/** The page head of the processes place, on every state of it. */

function ProcessHead() {
  const { t: tt } = useText();
  return (
    <PluginHead
      icon="flow"
      title={tt("ui.bpmn-src-reader.processes-processes")}
    />
  );
}

/** What the host hands the place: where the reader is and the ways out of it. */
export type ProcessesHost = {
  mobile: boolean;
  /** Opens a file of the place, or its gallery for null. */
  open: (path: string | null) => void;
  openRecord: (id: string) => void;
  /** The records of the corpus, read when the place draws. */
  records?: () => ProcessRecord[];
  /** Opens a decision of a DMN model on the DMN page. */
  openDecision?: (model: string, decision: string) => void;
};

/** The files read once per plugin load, so a visit back does not read them again. */
export class ProcessFiles {
  files: LoadedProcesses | null = null;

  /** Keeps what was read for the next visit. */
  keep(files: LoadedProcesses | null): void {
    this.files = files;
  }
}

/** The quiet line saying where the models are maintained; nothing when the project does not say. */
export function MaintainedIn({
  maintenance,
}: {
  maintenance: Maintenance | null;
}) {
  const { t } = useText();
  if (!maintenance) return null;
  if (maintenance.maintained_by === "registry")
    return (
      <span data-testid="model-maintenance">
        {t("ui.bpmn-src-reader.processes-maintained-records")}
      </span>
    );
  if (!maintenance.tool)
    return (
      <span data-testid="model-maintenance">
        {maintenance.url ? (
          <a href={maintenance.url} target="_blank" rel="noreferrer noopener">
            {t("ui.bpmn-src-reader.processes-maintained-modeler")}
          </a>
        ) : (
          t("ui.bpmn-src-reader.processes-maintained-modeler")
        )}
      </span>
    );
  return (
    <span data-testid="model-maintenance">
      {t("ui.bpmn-src-reader.processes-maintained")}{" "}
      {maintenance.url ? (
        <a href={maintenance.url} target="_blank" rel="noreferrer noopener">
          {maintenance.tool}
        </a>
      ) : (
        maintenance.tool
      )}
    </span>
  );
}

// @facet: customization/documents/processes
// @facet-role: primary
export function ProcessesPlace({
  host,
  rest,
  call,
  state,
  setState,
  store,
}: {
  host: ProcessesHost;
  rest: string;
  /** The way to the host: the plugin's own `bus.call`. */
  call: Call;
  /** The area's state: the place's filters and view, kept by the host. */
  state: object;
  setState: (next: object) => void;
  store: ProcessFiles;
}) {
  const s: PlaceState = { ...INITIAL, ...(state as Partial<PlaceState>) };
  const set = (patch: Partial<PlaceState>) => setState({ ...s, ...patch });
  const [cached, setCachedState] = useState<{
    files: LoadedProcesses | null;
  }>({
    files: store.files,
  });
  const setCached = (next: { files: LoadedProcesses | null }) => {
    store.keep(next.files);
    setCachedState(next);
  };
  const [failure, setFailure] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (cached.files) return;
    let alive = true;
    loadProcesses(call).then(
      (files) => alive && setCached({ files }),
      (e: unknown) =>
        alive && setFailure(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      alive = false;
    };
    // `call` is stable for the page's lifetime; a retry or a cleared cache reloads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt, cached.files === null]);

  const load: Load = cached.files
    ? { state: "ready", loaded: cached.files }
    : failure !== null
      ? { state: "error", reason: failure }
      : { state: "loading" };

  const reread = () => {
    setCached({ files: null });
    setFailure(null);
    setAttempt((n) => n + 1);
  };
  if (load.state === "loading")
    return (
      <div
        className="t-page t-stack"
        style={{ gap: 20 }}
        data-testid="process-loading"
      >
        <ProcessHead />
        <EmptyState
          plain
          icon="flow"
          title={tx("ui.bpmn-src-reader.processes-reading-process-files")}
        />
      </div>
    );
  if (load.state === "error")
    return (
      <Plain
        tone="error"
        title={tx("ui.bpmn-src-reader.processes-process-files-cannot-read")}
        body={load.reason}
        action={
          <Button icon="refresh" onClick={reread}>
            {tx("ui.bpmn-src-reader.processes-read-again")}
          </Button>
        }
      />
    );

  const open = (path: string) => host.open(path);
  const { files, dir, maintenance, decisions } = load.loaded;
  const index = processIndex(host.records?.() ?? []);
  const linksOf = (file: string) => linksFor(index, dir, file);

  if (!files.length)
    return (
      <Plain
        title={tx("ui.bpmn-src-reader.processes-no-process-file")}
        body={tx("ui.bpmn-src-reader.processes-there-no-bpmn-file-under-docs")}
      />
    );

  if (rest) {
    const wanted = rest;
    const file =
      files.find((f) => f.path === wanted) ??
      // A record names the model from the repository root.
      files.find((f) => modelPath(dir, f.path) === wanted) ??
      // A shorter address names whole trailing path segments: "a.bpmn" is not "xa.bpmn".
      files.find((f) => f.path.endsWith(`/${wanted}`));
    if (!file)
      return (
        <Plain
          title={tx("ui.bpmn-src-reader.processes-process-file-does-not-exist")}
          body={wanted}
        />
      );
    if (!file.ok)
      return (
        <UnreadablePlace
          file={file}
          onBack={() => host.open(null)}
          onRetry={reread}
        />
      );
    return (
      <Workspace
        mobile={host.mobile}
        process={file.process}
        s={s}
        set={set}
        links={linksOf(file.path)}
        decisions={decisions}
        onBack={() => host.open(null)}
        onOpenRecord={host.openRecord}
        onOpenDecision={host.openDecision}
      />
    );
  }

  const readable = files.filter(
    (f): f is Extract<LoadedFile, { ok: true }> => f.ok,
  );
  const broken = files.filter(
    (f): f is Extract<LoadedFile, { ok: false }> => !f.ok,
  );
  const q = s.query.trim().toLowerCase();
  const summaries = readable.map((f) => summarize(f.process, linksOf(f.path)));
  const matching = summaries.filter(
    (p) =>
      (!q ||
        p.name.toLowerCase().includes(q) ||
        p.file.toLowerCase().includes(q)) &&
      (s.facet !== "warn" || p.warnings > 0) &&
      (s.facet !== "records" || !!p.records),
  );
  const pageSize = host.mobile ? 6 : 12;
  const pages = Math.max(1, Math.ceil(matching.length / pageSize));
  const page = Math.min(s.page, pages);
  return (
    <div data-testid="process-gallery">
      <views.ProcessCollection
        state={
          !readable.length
            ? "empty"
            : matching.length
              ? "ready"
              : "filtered-empty"
        }
        view={s.view}
        items={matching.slice((page - 1) * pageSize, page * pageSize)}
        total={matching.length}
        page={page}
        pageSize={pageSize}
        query={s.query}
        withWarnings={summaries.filter((p) => p.warnings).length}
        withRecords={summaries.filter((p) => p.records).length}
        facet={s.facet}
        maintenance={<MaintainedIn maintenance={maintenance} />}
        mobile={host.mobile}
        onView={(view) => set({ view })}
        onQuery={(query) => set({ query, page: 1 })}
        onFacet={(facet) =>
          set({ facet: s.facet === facet ? null : facet, page: 1 })
        }
        onPage={(p) => set({ page: p })}
        onReset={() => set({ query: "", facet: null, page: 1 })}
        onOpen={(path) => {
          set({
            ...FRESH_DIAGRAM,
            diagram: null,
            panel: "detail",
            zoom: 100,
            findings: false,
          });
          open(path);
        }}
      />
      {broken.length ? (
        <div
          className="t-page t-stack"
          data-testid="process-unreadable"
          role="status"
        >
          <span className="t-label">
            {tx("ui.bpmn-src-reader.processes-these-files-could-not-read")}
          </span>
          {broken.map((f) => (
            <Button
              key={f.path}
              variant="quiet"
              icon="warning"
              onClick={() => open(f.path)}
            >
              {f.path}
            </Button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function UnreadablePlace({
  file,
  onBack,
  onRetry,
}: {
  file: Extract<LoadedFile, { ok: false }>;
  onBack: () => void;
  onRetry: () => void;
}) {
  const u = file.unreadable;
  if (u.line === undefined)
    return (
      <div className="t-page" data-testid="process-unreadable-file">
        <EmptyState
          tone="error"
          title={tx("ui.bpmn-src-reader.processes-process-file-cannot-read")}
          body={`${file.path}: ${u.error}`}
          action={
            <Button icon="refresh" onClick={onRetry}>
              {tx("ui.bpmn-src-reader.processes-read-again")}
            </Button>
          }
        />
      </div>
    );
  return (
    <div data-testid="process-unreadable-file">
      <views.ProcessUnreadable
        file={file.path}
        error={u.error}
        line={u.line}
        excerpt={u.excerpt}
        onBack={onBack}
        onRetry={onRetry}
      />
    </div>
  );
}

function Workspace({
  mobile,
  process,
  s,
  set,
  links,
  decisions,
  onBack,
  onOpenRecord,
  onOpenDecision,
}: {
  mobile: boolean;
  process: MappedProcess;
  s: PlaceState;
  set: (patch: Partial<PlaceState>) => void;
  links: ElementLinks;
  decisions: DecisionIndex;
  onBack: () => void;
  onOpenRecord: (id: string) => void;
  onOpenDecision?: (model: string, decision: string) => void;
}) {
  // An element named by the address opens the diagram that draws it.
  const current: MappedDiagram | undefined =
    process.diagrams.find((d) => d.id === s.diagram) ??
    (s.selected
      ? process.diagrams.find((d) =>
          d.diagram.shapes.some((x) => x.id === s.selected),
        )
      : undefined) ??
    process.diagrams[0];
  if (!current)
    return (
      <Plain
        title={tx("ui.bpmn-src-reader.processes-file-draws-no-diagram")}
        body={process.warnings.join("\n") || process.file}
      />
    );
  const walk = walkAt(current, { step: s.walk, choices: s.choices });
  const path = walkPath(current, s.choices);
  return (
    <div data-testid="process-workspace">
      <views.ProcessWorkspace
        name={process.name}
        file={process.file}
        diagram={current.diagram}
        metrics={current.metrics}
        diagrams={process.diagrams.map((d) => ({
          id: d.id,
          name: d.name || fileStem(process.file),
          elements: d.elements,
        }))}
        activeDiagram={current.id}
        selected={walk ? null : s.selected}
        walk={walk}
        panel={s.panel}
        findings={current.findings}
        findingsOpen={s.findings}
        outlineQuery={s.outlineQuery}
        zoom={s.zoom}
        linked={links}
        decisions={decisions}
        onOpenDecision={onOpenDecision}
        mobile={mobile}
        outlineOpen={s.outline}
        onDiagram={(id) => set({ ...FRESH_DIAGRAM, diagram: id })}
        onSelect={(id) =>
          set({ selected: id, panel: "detail", outline: false })
        }
        onPanel={(panel) => set({ panel })}
        onZoom={(dir) =>
          set({
            zoom:
              dir === "fit"
                ? 100
                : Math.max(
                    25,
                    Math.min(200, s.zoom + (dir === "in" ? 25 : -25)),
                  ),
          })
        }
        onOutlineQuery={(outlineQuery) => set({ outlineQuery })}
        onOutline={() => set({ outline: !s.outline })}
        onFindings={() => set({ findings: !s.findings })}
        onWalk={(action, edge) => {
          if (action === "start") {
            // Without a start event there is no walk to take.
            if (path.nodes.length)
              set({ walk: 1, panel: "walkthrough", choices: {} });
          } else if (action === "stop") set({ walk: 0, choices: {} });
          else if (action === "next") set({ walk: s.walk + 1 });
          else if (action === "back") set({ walk: Math.max(1, s.walk - 1) });
          else if (action === "choose" && walk?.current && edge)
            set({
              choices: { ...s.choices, [walk.current]: edge },
              walk: s.walk + 1,
            });
        }}
        onOpenRecord={onOpenRecord}
        onBack={onBack}
      />
    </div>
  );
}

/** The address mark between a file and the element it opens on, as a record
 * page writes it: `<file>/-/<element>`. */
const ELEMENT_MARK = "/-/";

/** Splits an address into the file and the element it names, if any. */
export function splitAddress(rest: string): {
  path: string;
  element: string | null;
} {
  const at = rest.lastIndexOf(ELEMENT_MARK);
  if (at < 0) return { path: rest, element: null };
  return {
    path: rest.slice(0, at),
    element: rest.slice(at + ELEMENT_MARK.length) || null,
  };
}
