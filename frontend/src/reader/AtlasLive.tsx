import { workspaceAddress } from "@/workspace-address";
import { switchWorkspace, useWorkspaceControls, WorkspaceSwitcher } from "./global-workspaces";
/** The run behind Atlas: read the corpus stream, show the boot screen,
 * build the model, then hand over to the surface. */

import { useEffect, useRef, useState } from "react";
import { Button } from "@facet-tools/ui";
import {
  INDEX_PHASES,
  initialStatus,
  loadCorpus,
  phaseRank,
  subscribeCorpus,
  type AtlasModel,
  type CorpusSource,
  type CorpusStreamOptions,
  type IndexStatus,
} from "@/model";

import { BootScreen } from "@/chrome";
import type { DerivedGlossaryGroup } from "@/derive";
import type { SourceViewSummary } from "@/chrome/source-view";
import Atlas from "./Atlas";
import type { Addressing } from "./route";
import { useT, ReaderText } from "./text";
import { sharePercent } from "../share";

/** Progress combines the phase rank with its measured fraction.
 * Enumeration has no denominator: it is still discovering that denominator.
 * Keep this rule here even if a host supplies an estimated total while counting.
 * Otherwise the bar would claim a measured fraction while its label denies one. */

export function bootProgress(status: IndexStatus): number {
  const rank = Math.max(0, phaseRank(status.phase));
  const span = INDEX_PHASES.length - 1;
  const counting = status.phase === "enumerate";
  const within = !counting && status.total > 0 ? Math.min(1, status.done / status.total) : 0;
  return sharePercent(rank + within, span) ?? 0;
}

/** Milliseconds the mark needs to fly into the logo (`--t-motion-duration-move`). */
const FLIGHT_MS = 360;

/** What the boot screen shows for a scan status: a share only once there is a
 * total to measure it against, and a count only once it was taken. */

// @facet: registry/records/unmeasured-values
// @facet-role: primary
export function bootView(status: IndexStatus) {
  if (status.transport) {
    const { done, total, phase } = status.transport;
    return {
      phase: status.phase,
      transport: status.transport,
      file: "",
      progress:
        phase === "download" && total > 0
          ? Math.max(0, Math.min(100, Math.round((done / total) * 100)))
          : null,
      counts: { records: null, files: null, anchors: null },
    };
  }
  const counting = status.phase === "enumerate" || (status.total === 0 && status.phase !== "ready");
  const rank = phaseRank(status.phase);
  const recordsTaken = rank >= phaseRank("enumerate");
  const scanTaken = rank >= phaseRank("index");
  const count = (n: number, taken: boolean) => (n ? n : taken ? 0 : null);
  return {
    phase: status.phase,
    file: status.file || status.root || "",
    progress: counting ? null : bootProgress(status),
    counts: {
      records: count(status.records, recordsTaken),
      files: count(status.files, scanTaken),
      anchors: count(status.anchors, scanTaken),
    },
  };
}

type LiveProps = {
  reviewEnabled?: boolean;
  localChatGuide?: React.ComponentProps<typeof Atlas>["localChatGuide"];
  cacheSettingsUrl?: string;
  url?: string;
  /** A host-owned transport, such as an authenticated extension port. */
  streamOptions?: CorpusStreamOptions;
  /** Where the reader keeps its address (see `Addressing`). */
  addressing?: Addressing;
};

/** The run in the Atlas language: the boot screen and the surface speak it alike. */

export default function AtlasLive(props: LiveProps) {
  return (
    <ReaderText>
      <AtlasRun {...props} />
    </ReaderText>
  );
}

function AtlasRun({
  reviewEnabled,
  url = "/api/corpus",
  addressing = "path",
  streamOptions,
  cacheSettingsUrl,
  localChatGuide,
}: LiveProps) {
  const { t } = useT();
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<IndexStatus>(initialStatus);
  const [source, setSource] = useState<CorpusSource | null>(null);
  const [snapshot, setSnapshot] = useState<{ model: AtlasModel; source: CorpusSource } | null>(
    null,
  );
  const model = snapshot?.model;
  const workspaces = useWorkspaceControls();
  const { activeID, pending, commit, cancel } = workspaces ?? {};
  const requestURL = useRef(workspaceAddress(url, activeID ?? null));
  const [switchProgress, setSwitchProgress] = useState<{
    request: typeof pending;
    status: IndexStatus;
  } | null>(null);
  const [switchFailure, setSwitchFailure] = useState<{
    request: typeof pending;
    error: Error;
  } | null>(null);
  const switchError = switchFailure?.request === pending ? switchFailure?.error : undefined;
  const previous = useRef(url);
  const loaded = useRef<{ url: string; attempt: number } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [landed, setLanded] = useState(false);

  useEffect(() => {
    if (pending) return;
    if (previous.current !== url) {
      previous.current = url;
      requestURL.current = url;
    }
    const requested = requestURL.current;
    if (loaded.current?.url === requested && loaded.current.attempt === attempt) return;
    return subscribeCorpus(
      requested,
      {
        onStatus: setStatus,
        onReady: (received) => {
          setStatus((previous) => ({
            ...previous,
            transport: undefined,
            phase: "model",
            file: "",
            done: 0,
            total: 0,
          }));
          loaded.current = { url: requested, attempt };
          setSource(received);
        },
        onError: setError,
      },
      streamOptions,
    );
  }, [attempt, pending, url, streamOptions]);

  useEffect(() => {
    if (!source) return;
    try {
      const built = loadCorpus(source);
      // The build blocks the thread; running it in an effect puts the "model"
      // phase on screen first. The extra render pass is the point here.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setSnapshot({ model: built, source });
      setStatus((previous) => ({ ...previous, phase: "ready", records: built.recs.length }));
    } catch (caught) {
      setError(caught);
    }
  }, [source]);

  useEffect(() => {
    if (!pending || !commit) return;
    const targetURL = workspaceAddress(url, pending.id);
    const fail = (error: Error) => setSwitchFailure({ request: pending, error });
    return subscribeCorpus(
      targetURL,
      {
        onStatus: (status) => setSwitchProgress({ request: pending, status }),
        onReady: (received) => {
          try {
            const next = loadCorpus(received);
            if (!commit(pending)) return;
            requestURL.current = targetURL;
            loaded.current = { url: targetURL, attempt };
            setSnapshot({ model: next, source: received });
            setError(null);
          } catch (caught) {
            fail(caught instanceof Error ? caught : new Error(String(caught)));
          }
        },
        onError: fail,
      },
      streamOptions,
    );
  }, [pending, commit, url, streamOptions, attempt]);

  useEffect(() => {
    if (!model) return;
    const timer = window.setTimeout(() => setLanded(true), FLIGHT_MS);
    return () => window.clearTimeout(timer);
  }, [model]);

  if (error && !model) {
    const limited = error instanceof Error && error.message === "workspace load limit exceeded";
    return (
      <div className="t-app">
        <BootScreen
          phase={status.phase}
          transport={status.transport}
          progress={null}
          counts={bootView(status).counts}
          error={{
            title: t("ui.reader.atlaslive-atlas-could-not-read-records"),
            reason: limited
              ? t("ui.reader.atlaslive-workspace-load-limit-reached")
              : error instanceof Error
                ? error.message
                : String(error),
            actions: (
              <div className="t-row t-row--wrap">
                <WorkspaceSwitcher repair={!limited} />
                {limited && <WorkspaceLimitLink />}
              </div>
            ),
            onRetry: limited
              ? undefined
              : () => {
                  setError(null);
                  setLanded(false);
                  setSource(null);
                  setSnapshot(null);
                  setStatus(initialStatus);
                  setAttempt((n) => n + 1);
                },
          }}
        />
      </div>
    );
  }

  return (
    <>
      {model ? (
        <Atlas
          reviewEnabled={reviewEnabled && !workspaces}
          localChatGuide={localChatGuide}
          model={model}
          workspaceScope={activeID}
          workspaceTransition={
            pending ? (
              <WorkspaceTransition
                name={workspaces?.catalogue.workspaces.find((w) => w.id === pending.id)?.name}
                status={switchProgress?.request === pending ? switchProgress.status : undefined}
                error={switchError}
                retry={() => switchWorkspace(pending.id, pending.path, pending.records)}
                cancel={cancel}
              />
            ) : error ? (
              <WorkspaceTransition
                error={error instanceof Error ? error : new Error(String(error))}
                retry={() => {
                  setError(null);
                  setAttempt((n) => n + 1);
                }}
              />
            ) : null
          }
          workspaceLoading={!!pending && !switchError}
          // Glossary groups accompany records outside `loadCorpus`.
          glossaryGroups={
            (snapshot?.source as { glossaryGroups?: DerivedGlossaryGroup[] } | null)?.glossaryGroups
          }
          sourceView={(snapshot?.source as { sourceView?: SourceViewSummary } | null)?.sourceView}
          pluginSections={snapshot?.source as Readonly<Record<string, unknown>> | undefined}
          // A new subscription reads the repository again; the surface and its
          // address stay until the new model replaces the old one.
          onReread={() => setAttempt((n) => n + 1)}
          addressing={addressing}
        />
      ) : null}
      {!landed ? (
        <div className="t-app">
          <BootScreen cacheSettingsUrl={cacheSettingsUrl} {...bootView(status)} leaving={!!model} />
        </div>
      ) : null}
    </>
  );
}

function WorkspaceLimitLink() {
  const { t } = useT();
  const controls = useWorkspaceControls();
  return (
    <a
      className="atlas-workspace-limit-link"
      href={workspaceAddress("/settings/workspaces?settings=workspace-budget")}
      onClick={(event) => {
        if (controls) {
          event.preventDefault();
          controls.open(true);
        }
      }}
    >
      {t("ui.reader.atlaslive-configure-load-limit")}
    </a>
  );
}

function WorkspaceTransition({
  name,
  status = initialStatus(),
  error,
  retry,
  cancel,
}: {
  name?: string;
  status?: IndexStatus;
  error?: Error;
  retry: () => void;
  cancel?: () => void;
}) {
  const { t } = useT();
  const view = bootView(status);
  const limited = error?.message === "workspace load limit exceeded";
  return (
    <div className="atlas-workspace-veil">
      <BootScreen
        embedded
        {...view}
        file={view.file || name}
        error={
          error
            ? {
                title: t("ui.reader.atlaslive-atlas-could-not-read-records"),
                reason: limited
                  ? t("ui.reader.atlaslive-workspace-load-limit-reached")
                  : error.message,
                onRetry: limited ? undefined : retry,
                actions:
                  limited || cancel ? (
                    <div className="t-row t-row--wrap">
                      {limited && <WorkspaceLimitLink />}
                      {cancel && (
                        <Button variant="quiet" onClick={cancel}>
                          {t("ui.reader.atlaslive-stay-current-workspace")}
                        </Button>
                      )}
                    </div>
                  ) : undefined,
              }
            : undefined
        }
      />
    </div>
  );
}
