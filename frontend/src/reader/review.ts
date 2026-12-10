import { useCallback, useEffect, useRef, useState } from "react";

/** A scenario source a record can declare. */
export type ScenarioSource = "owner" | "code-review";
/** What a staged change sets: a source, or `none` to remove the field. */
export type StagedSource = ScenarioSource | "none";

/** One staged change, as `GET /api/review` reports it. */
export type ReviewEntry = {
  id: string;
  /** Record path relative to the project root. */
  path: string;
  scenario: string;
  /** The source the record declared when staged; absent when it declared none. */
  from?: ScenarioSource;
  to: StagedSource;
  record_sha256: string;
  staged_at: string;
  staged_by: "reader" | "mcp";
  /** The record changed since this was staged; patch and apply skip it. */
  stale: boolean;
};

export type ReviewSession = {
  active: boolean;
  started_at?: string;
  /** Domain, capability or feature ID; empty for the whole registry. */
  scope: string;
};

export type ReviewState = {
  state_file: string;
  entries: ReviewEntry[];
  session: ReviewSession;
};

/** A refused or failed review request, with the server's reason. */
export class ReviewError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function answer(response: Response): Promise<ReviewState> {
  if (!response.ok) {
    let message = response.statusText;
    try {
      message = ((await response.json()) as { error?: string }).error ?? message;
    } catch {
      // Not JSON: keep the status text.
    }
    throw new ReviewError(response.status, message);
  }
  return (await response.json()) as ReviewState;
}

/** Reads the state; `null` when it is unchanged since `etag`. */
export async function fetchReviewState(
  etag?: string,
  signal?: AbortSignal,
): Promise<{ state: ReviewState; etag: string } | null> {
  const response = await fetch("/api/review", {
    signal,
    cache: "no-store",
    headers: etag ? { "If-None-Match": etag } : undefined,
  });
  if (response.status === 304) return null;
  const state = await answer(response);
  return { state, etag: response.headers.get("ETag") ?? "" };
}

function write(path: string, method: "POST" | "DELETE", body: unknown): Promise<ReviewState> {
  return fetch(path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }).then(answer);
}

/** Stages a scenario's source. Setting the declared source drops the entry. */
export const setScenarioSource = (id: string, scenario: string, to: StagedSource) =>
  write("/api/review/source", "POST", { id, scenario, to });

/** Drops the staged change of one scenario. */
export const clearScenarioSource = (id: string, scenario: string) =>
  write("/api/review/source", "DELETE", { id, scenario });

/** Starts a review session, replacing any earlier one. */
export const startReviewSession = (scope: string) =>
  write("/api/review/session", "POST", { scope });

/** Ends the review session; staged changes stay. */
export const endReviewSession = () => write("/api/review/session", "DELETE", {});

export type ReviewController = {
  state: ReviewState | undefined;
  busy: boolean;
  error: ReviewError | Error | undefined;
  setSource: (id: string, scenario: string, to: StagedSource) => void;
  clearSource: (id: string, scenario: string) => void;
  startSession: (scope: string) => void;
  endSession: () => void;
};

const POLL_MS = 2000;

// @facet: workspace/hosting/registry-review
// @facet-role: related
/**
 * The project's staged scenario source changes. The host has no push channel
 * for them, so this polls; an unchanged state costs one 304.
 */
export function useReview(enabled: boolean): ReviewController | undefined {
  const [state, setState] = useState<ReviewState>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ReviewError | Error>();
  const etag = useRef<string | undefined>(undefined);
  // Counts the writes; a poll that began before the latest one read a state
  // the write has replaced, and would put an old state back.
  const writes = useRef(0);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    let next: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      if (typeof document === "undefined" || document.visibilityState !== "hidden") {
        try {
          const began = writes.current;
          const read = await fetchReviewState(etag.current, controller.signal);
          if (read && !controller.signal.aborted && began === writes.current) {
            etag.current = read.etag;
            setState(read.state);
          }
        } catch {
          // A later poll retries an unavailable host.
        }
      }
      if (!controller.signal.aborted) next = setTimeout(refresh, POLL_MS);
    };
    void refresh();
    return () => {
      controller.abort();
      clearTimeout(next);
    };
  }, [enabled]);

  const submit = useCallback((request: () => Promise<ReviewState>) => {
    setBusy(true);
    setError(undefined);
    writes.current++;
    void request()
      .then((next) => {
        writes.current++;
        etag.current = undefined;
        setState(next);
      })
      .catch((reason: unknown) =>
        setError(reason instanceof Error ? reason : new Error(String(reason))),
      )
      .finally(() => setBusy(false));
  }, []);

  if (!enabled) return;
  return {
    state,
    busy,
    error,
    setSource: (id, scenario, to) => submit(() => setScenarioSource(id, scenario, to)),
    clearSource: (id, scenario) => submit(() => clearScenarioSource(id, scenario)),
    startSession: (scope) => submit(() => startReviewSession(scope)),
    endSession: () => submit(endReviewSession),
  };
}
