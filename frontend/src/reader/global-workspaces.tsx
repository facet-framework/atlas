// @facet: workspace/hosting/workspace-catalogue
// @facet-role: primary

import {
  createContext,
  useContext,
  useCallback,
  useEffect,
  useState,
  useRef,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  Button,
  Dialog,
  Field,
  Icon,
  IconButton,
  MenuButton,
  Select,
  Spinner,
  TextInput,
} from "@facet-tools/ui";
import i18n from "@/i18n";
import { useT, type T } from "./text";
import { requestedWorkspaceProduct } from "./navigation";
import { href, workspaceSwitchPath } from "./route";
import {
  WORKSPACE_COMMITTED,
  workspaceAddress,
  workspaceID,
  type WorkspaceRecordsView,
} from "@/workspace-address";

const endpoint = "/api/global/workspaces";
const examplePattern = "/workspace/apps/*";
const projectCommands = (t: T) =>
  t("ui.reader.global-workspaces-show-me-project-show-me-project").split("|");

type Workspace = {
  id: string;
  name: string;
  root: string;
  problem?: string;
  bytes: number;
  limitExceeded?: boolean;
};
const isAvailable = (workspace: Workspace) => !workspace.problem && !workspace.limitExceeded;

type Catalogue = {
  patterns: string[] | null;
  limitMiB: number;
  totalBytes: number;
  default: string;
  workspaces: Workspace[];
  problems: string[];
  patternsChecked: Record<string, { matches: number; problem?: string; bytes: number }>;
};
type WorkspaceNavigation = {
  id: string;
  path: string;
  records?: WorkspaceRecordsView;
};
const WORKSPACE_REQUESTED = "atlas:workspace-requested";

type WorkspaceControls = {
  activeID?: string | null;
  pending?: WorkspaceNavigation | null;
  commit?: (request: WorkspaceNavigation) => boolean;
  cancel?: () => void;
  applySettings?: (catalogue: Catalogue, id: string) => void;
  open: (focusLimit?: boolean) => void;
  catalogue: Catalogue;
  command: (question: string) => boolean;
};
const Controls = createContext<WorkspaceControls | null>(null);

export const useWorkspaceControls = () => useContext(Controls);

export function switchWorkspace(id: string, path?: string, records?: WorkspaceRecordsView) {
  if (path === undefined && id === workspaceID()) return;
  const destination = path ?? workspaceSwitchPath(window.location.pathname);
  const request = new CustomEvent<WorkspaceNavigation>(WORKSPACE_REQUESTED, {
    detail: { id, path: destination, records },
    cancelable: true,
  });
  if (window.dispatchEvent(request)) window.location.assign(workspaceAddress(destination, id));
}

export function WorkspaceSwitcher({ repair = false }: { repair?: boolean }) {
  const { t } = useT();
  const controls = useWorkspaceControls();
  if (!controls) return null;
  const label = t("ui.reader.global-workspaces-workspace");
  const available = controls.catalogue.workspaces.filter(isAvailable);
  if (available.length < 2) {
    return repair ? (
      <Button variant="quiet" onClick={() => controls.open()}>
        {t("ui.reader.global-workspaces-workspaces")}
      </Button>
    ) : null;
  }
  const current = controls.catalogue.workspaces.find(
    (w) => w.id === (controls.activeID ?? workspaceID()),
  );
  return (
    <div className="atlas-workspace-picker">
      <MenuButton
        className="atlas-workspace-trigger"
        variant="quiet"
        size="small"
        aria-label={current ? `${label}: ${current.name}` : label}
        menuLabel={label}
        groups={[
          {
            select: "single",
            items: available.map((w) => ({
              key: w.id,
              label: w.name,
              sub: <span className="t-mono">{w.root}</span>,
              checked: w.id === current?.id,
              onSelect: () => {
                if (w.id !== current?.id) switchWorkspace(w.id);
              },
            })),
          },
        ]}
      >
        <span className="atlas-workspace-name">{current?.name ?? label}</span>
      </MenuButton>
      {repair && (
        <Button variant="quiet" onClick={() => controls.open()}>
          {t("ui.reader.global-workspaces-workspaces")}
        </Button>
      )}
    </div>
  );
}

export function StandaloneWorkspaces({ children }: { children: ReactNode }) {
  const { t } = useT();
  const [catalogue, setCatalogue] = useState<Catalogue | null | undefined>();
  const [activeID, setActiveID] = useState(workspaceID);
  const [pending, setPending] = useState<WorkspaceNavigation | null>(null);
  const pendingRef = useRef<WorkspaceNavigation | null>(null);
  const cancel = useCallback(() => {
    pendingRef.current = null;
    setPending(null);
  }, []);
  const commit = useCallback(
    (request: WorkspaceNavigation) => {
      if (pendingRef.current !== request) return false;
      const address = workspaceAddress(request.path, request.id);
      window.history.pushState(null, "", address);
      setActiveID(request.id);
      cancel();
      window.dispatchEvent(new CustomEvent(WORKSPACE_COMMITTED, { detail: request }));
      return true;
    },
    [cancel],
  );
  const queue = useCallback((request: WorkspaceNavigation) => {
    pendingRef.current = request;
    setPending(request);
  }, []);
  const applySettings = (value: Catalogue, id: string) => {
    const path = workspaceSwitchPath(window.location.pathname);
    if (!activeID) {
      window.history.replaceState(null, "", workspaceAddress(path, id));
      setActiveID(id);
    } else {
      queue({ id, path });
    }
    setCatalogue(value);
    setShowSettings(false);
  };
  useEffect(() => {
    if (!catalogue) return;
    const known = (id: string) => catalogue.workspaces.some((w) => w.id === id && !w.problem);
    const onRequest = (event: Event) => {
      const request = (event as CustomEvent<WorkspaceNavigation>).detail;
      if (!known(request.id)) return;
      event.preventDefault();
      if (request.id === activeID) {
        cancel();
        if (request.path !== window.location.pathname + window.location.hash) {
          window.history.pushState(null, "", workspaceAddress(request.path, request.id));
          window.dispatchEvent(new PopStateEvent("popstate"));
          window.scrollTo({ top: 0 });
        }
        return;
      }
      queue(request);
      window.scrollTo({ top: 0 });
    };
    const onPop = (event: PopStateEvent) => {
      if (workspaceID() === activeID) {
        cancel();
        return;
      }
      // A native traversal already selected its history entry. Reopen that
      // address as written so the old model never runs with the new context.
      event.stopImmediatePropagation();
      window.location.reload();
    };
    window.addEventListener(WORKSPACE_REQUESTED, onRequest);
    window.addEventListener("popstate", onPop, true);
    return () => {
      window.removeEventListener(WORKSPACE_REQUESTED, onRequest);
      window.removeEventListener("popstate", onPop, true);
    };
  }, [activeID, catalogue, cancel, queue]);
  const [problem, setProblem] = useState("");
  const [showSettings, setShowSettings] = useState(
    () => new URLSearchParams(window.location.search).get("settings") === "workspace-budget",
  );
  const [focusLimit, setFocusLimit] = useState(showSettings);
  const [matches, setMatches] = useState<{ workspaces: Workspace[]; path?: string } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    fetch(endpoint, { signal: controller.signal })
      .then(async (response) => {
        if (response.status === 404) {
          setCatalogue(null);
          return;
        }
        if (!response.ok) throw new Error(await response.text());
        const value: Catalogue = await response.json();
        if (!workspaceID() && value.default) {
          const address = workspaceAddress(
            window.location.pathname + window.location.hash,
            value.default,
          );
          window.history.replaceState(null, "", address);
          setActiveID(value.default);
        }
        setCatalogue(value);
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setProblem(String(error));
      });
    return () => controller.abort();
  }, []);
  if (problem) return <p role="alert">{problem}</p>;
  if (catalogue === undefined) return null;
  if (!catalogue) return children;

  async function openSettings(focus = false) {
    setFocusLimit(focus);
    try {
      const response = await fetch(endpoint);
      if (response.ok) setCatalogue(await response.json());
    } catch {
      // The form can still use the last catalogue if Atlas is reconnecting.
    } finally {
      setShowSettings(true);
    }
  }

  const active =
    catalogue.workspaces.some((w) => w.id === activeID && !w.problem) || (!!activeID && !!pending);
  function command(question: string) {
    const product = requestedWorkspaceProduct(question);
    if (product) {
      const eligible = catalogue?.workspaces.filter(isAvailable) ?? [];
      const exact = eligible.filter(
        (w) => w.name.toLowerCase() === product || w.root.toLowerCase() === product,
      );
      const candidates = exact.length
        ? exact
        : eligible.filter(
            (w) =>
              w.name.toLowerCase().replace(/^facet[ -]/, "") ===
              product.replace(/^(?:workspace |facet[ -])+/, ""),
          );
      const path = href({ area: "product" });
      if (candidates.length === 1) switchWorkspace(candidates[0].id, path);
      else if (candidates.length > 1) setMatches({ workspaces: candidates, path });
      return candidates.length > 0;
    }
    if ((catalogue?.workspaces.filter(isAvailable).length ?? 0) < 2) return false;
    const normalized = question.trim().toLocaleLowerCase();
    const prefix = ["en", "de"]
      .flatMap((language) => projectCommands(i18n.getFixedT(language)))
      .map((command) => command.toLocaleLowerCase() + " ")
      .find((command) => normalized.startsWith(command));
    if (!prefix) return false;
    const target = normalized
      .slice(prefix.length)
      .trim()
      .replace(/[.!?]$/, "")
      .trim();
    if (!target) return false;
    const available =
      catalogue?.workspaces.filter(
        (w) =>
          isAvailable(w) &&
          (w.name.toLocaleLowerCase() === target || w.root.toLocaleLowerCase() === target),
      ) ?? [];
    if (!available.length) return false;
    if (available.length === 1 && available[0].id !== workspaceID())
      switchWorkspace(available[0].id);
    else setMatches({ workspaces: available });
    return true;
  }
  return (
    <Controls.Provider
      value={{
        catalogue,
        activeID,
        pending,
        commit,
        cancel,
        applySettings,
        open: (focus) => void openSettings(focus),
        command,
      }}
    >
      {active ? (
        children
      ) : (
        <main className="atlas-workspace-start">
          <h1 className="t-h1">{t("ui.reader.global-workspaces-workspaces")}</h1>
          <WorkspaceSettings catalogue={catalogue} />
        </main>
      )}
      {showSettings && (
        <Dialog
          open
          title={t("ui.reader.global-workspaces-workspaces")}
          onOpenChange={(open) => {
            if (!open) setShowSettings(false);
          }}
        >
          <WorkspaceSettings catalogue={catalogue} focusLimit={focusLimit} />
        </Dialog>
      )}
      {matches && (
        <Dialog
          open
          title={t("ui.reader.global-workspaces-workspace")}
          onOpenChange={(open) => {
            if (!open) setMatches(null);
          }}
        >
          {matches.workspaces.length === 0 && (
            <p role="status">{t("ui.reader.global-workspaces-no-matching-workspace")}</p>
          )}
          <div className="t-stack">
            {matches.workspaces.map((w) => (
              <Button
                key={w.id}
                disabled={w.id === workspaceID() && matches.path === undefined}
                onClick={() => {
                  setMatches(null);
                  switchWorkspace(w.id, matches.path);
                }}
              >
                {w.root}
              </Button>
            ))}
          </div>
        </Dialog>
      )}
    </Controls.Provider>
  );
}

async function scanWorkspaces(
  path: string,
  patterns: string[],
  defaultID: string,
  limitMiB: number,
  signal?: AbortSignal,
): Promise<Catalogue> {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ patterns, default: defaultID, limitMiB }),
    signal,
  });
  if (!response.ok) throw new Error((await response.text()).trim());
  return response.json();
}

export function WorkspaceSettings({
  catalogue,
  focusLimit = false,
}: {
  catalogue: Catalogue;
  focusLimit?: boolean;
}) {
  const { t } = useT();
  const controls = useWorkspaceControls();
  const [patterns, setPatterns] = useState(catalogue.patterns ?? []);
  const [limit, setLimit] = useState(String(catalogue.limitMiB));
  const limitMiB = Number(limit);
  const validLimit = Number.isInteger(limitMiB) && limitMiB >= 1 && limitMiB <= 512;
  const [draft, setDraft] = useState("");
  const inputRef = useRef<HTMLDivElement>(null);
  const limitRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!focusLimit) return;
    const frame = window.requestAnimationFrame(() =>
      limitRef.current?.querySelector("input")?.focus(),
    );
    return () => window.cancelAnimationFrame(frame);
  }, [focusLimit]);
  const pattern = draft.trim();
  const [checked, setChecked] = useState({ patterns, limitMiB, result: catalogue, error: "" });
  const savedPatterns = catalogue.patterns ?? [];
  const matchesSaved =
    limitMiB === catalogue.limitMiB &&
    patterns.length === savedPatterns.length &&
    patterns.every((item, index) => item === savedPatterns[index]);
  const checking =
    validLimit && !matchesSaved && (checked.patterns !== patterns || checked.limitMiB !== limitMiB);
  const validationError = matchesSaved ? "" : checked.error;
  const preview = matchesSaved ? catalogue : checked.result;
  const overLimit = preview.totalBytes > limitMiB * 1048576;
  const blocked = preview.workspaces.filter((w) => w.limitExceeded);
  const formatSize = (bytes: number) => {
    const unit = bytes > 0 && bytes < 1048576 ? "KiB" : "MiB";
    const format = new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 2 });
    return `${format.format(bytes / (unit === "KiB" ? 1024 : 1048576))} ${unit}`;
  };
  const [defaultID, setDefaultID] = useState(catalogue.default);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const canAdd = pattern.length > 0 && !patterns.includes(pattern) && !pending;

  function addPattern() {
    if (!canAdd) return;
    setPatterns((items) => [...items, pattern]);
    setDraft("");
    inputRef.current?.querySelector("input")?.focus();
  }

  useEffect(() => {
    if (!validLimit || matchesSaved) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      scanWorkspaces(endpoint + "/validate", patterns, "", limitMiB, controller.signal)
        .then((result) => {
          if (controller.signal.aborted) return;
          setChecked({ patterns, limitMiB, result, error: "" });
          setDefaultID((current) =>
            result.workspaces.some((w) => !w.problem && w.id === current)
              ? current
              : result.default,
          );
        })
        .catch((cause: unknown) => {
          if (!controller.signal.aborted) {
            setChecked({ patterns, limitMiB, result: catalogue, error: String(cause) });
          }
        });
    }, 180);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [patterns, catalogue, validLimit, limitMiB, matchesSaved]);

  async function submit() {
    if (pending || checking || validationError || !validLimit) return;
    setPending(true);
    setError("");
    try {
      const value = await scanWorkspaces(endpoint, patterns, defaultID, limitMiB);
      const current = workspaceID();
      const currentAvailable = value.workspaces.some((w) => !w.problem && w.id === current);
      if (!currentAvailable || (value.default !== catalogue.default && value.default !== current)) {
        if (value.default && controls?.applySettings) {
          controls.applySettings(value, value.default);
        } else {
          window.location.replace(
            workspaceAddress(workspaceSwitchPath(window.location.pathname), value.default),
          );
        }
      } else {
        window.location.reload();
      }
    } catch (problem) {
      setError(String(problem));
    } finally {
      setPending(false);
    }
  }

  return (
    <form
      className="atlas-workspace-form t-stack"
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        void submit();
      }}
    >
      <Field label={t("ui.reader.global-workspaces-absolute-directory-patterns")}>
        {(id) => (
          <div className="atlas-pattern-entry" ref={inputRef}>
            <TextInput
              id={id}
              mono
              value={draft}
              onValueChange={setDraft}
              placeholder={examplePattern}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                event.preventDefault();
                addPattern();
              }}
            />
            <Button icon="plus" onClick={addPattern} disabled={!canAdd}>
              {t("ui.reader.global-workspaces-add")}
            </Button>
          </div>
        )}
      </Field>
      {patterns.length > 0 && (
        <ul
          className="t-surface atlas-pattern-list"
          aria-label={t("ui.reader.global-workspaces-absolute-directory-patterns")}
        >
          {patterns.map((item) => {
            const result = preview.patternsChecked[item];
            const valid = result && result.matches > 0 && !result.problem;
            const label =
              validationError ||
              result?.problem ||
              (valid
                ? t("ui.reader.global-workspaces-matching-configuration-found")
                : t("ui.reader.global-workspaces-no-matching-configuration"));
            return (
              <li key={item} className="atlas-pattern-row">
                <span className="atlas-pattern-status">
                  {checking && !result ? (
                    <Spinner label={t("ui.reader.global-workspaces-checking-pattern")} />
                  ) : (
                    <span
                      className={valid ? "t-ok" : "t-bad"}
                      role="img"
                      aria-label={label}
                      title={label}
                    >
                      <Icon name={valid ? "check" : "close"} size={16} />
                    </span>
                  )}
                </span>
                <code title={item}>{item}</code>
                <span className="atlas-pattern-size">
                  {result ? formatSize(result.bytes) : "—"}
                </span>
                <IconButton
                  icon="close"
                  variant="quiet"
                  label={t("ui.reader.global-workspaces-remove-pattern", { pattern: item })}
                  disabled={pending}
                  onClick={() => {
                    setPatterns((items) => items.filter((value) => value !== item));
                    inputRef.current?.querySelector("input")?.focus();
                  }}
                />
              </li>
            );
          })}
        </ul>
      )}
      <div className="atlas-workspace-usage" aria-live="polite">
        <span>{t("ui.reader.global-workspaces-total-size")}</span>
        <strong className={checking || !validLimit ? "" : overLimit ? "t-bad" : "t-ok"}>
          {checking ? "…" : formatSize(preview.totalBytes)} /{" "}
          {validLimit ? formatSize(limitMiB * 1048576) : "—"}
        </strong>
      </div>
      <Field label={t("ui.reader.global-workspaces-load-limit-mib")}>
        {(id) => (
          <div ref={limitRef}>
            <TextInput
              id={id}
              type="number"
              min={1}
              max={512}
              step={1}
              value={limit}
              onValueChange={setLimit}
            />
          </div>
        )}
      </Field>
      {!checking && blocked.length > 0 && (
        <div role="status" className="t-bad">
          <p>{t("ui.reader.global-workspaces-workspace-load-limit-reached")}</p>
          <ul>
            {blocked.map((w) => (
              <li key={w.id} title={w.root}>
                {w.name} · {formatSize(w.bytes)}
              </li>
            ))}
          </ul>
        </div>
      )}
      <Field label={t("ui.reader.global-workspaces-default-workspace")}>
        {(id) => (
          <Select
            id={id}
            value={defaultID}
            disabled={checking || !!validationError || pending}
            onValueChange={setDefaultID}
            placeholder={t("ui.reader.global-workspaces-choose-after-checking")}
            options={preview.workspaces.map((w) => ({
              value: w.id,
              label: `${w.name} · ${w.root}`,
              disabled: !!w.problem,
            }))}
          />
        )}
      </Field>
      {preview.problems.length > 0 && (
        <ul>
          {preview.problems.map((issue, i) => (
            <li key={i}>{issue}</li>
          ))}
        </ul>
      )}
      {(error || validationError) && <p role="alert">{error || validationError}</p>}
      <div className="t-row t-row--wrap atlas-workspace-actions">
        <Button
          type="submit"
          variant="primary"
          disabled={pending || checking || !!validationError || !validLimit}
        >
          {t("ui.reader.global-workspaces-save")}
        </Button>
      </div>
    </form>
  );
}
