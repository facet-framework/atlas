/**
 * A page's git history, read from the host's `repo.log` when a layout opens it.
 *
 * It says one of four things and never draws an empty stand-in: still asking,
 * the host's refusal, "not versioned" (no repository holds the wiki), or the
 * commits, with a note when the clone is shallow and the list may be short.
 *
 * @facet: customization/documents/wiki-plugin
 * @facet-role: related
 */

import { useEffect, useState } from "react";
import { useOptionalCall } from "../bus";

export type Commit = {
  hash: string;
  author: string;
  date: string;
  subject: string;
};

export type PageLog =
  | { kind: "pending" }
  | { kind: "failed"; message: string }
  | { kind: "unversioned" }
  | { kind: "log"; commits: Commit[]; shallow: boolean };

type Answer = { unversioned?: boolean; shallow?: boolean; commits?: unknown };

/** Reads one answer of `repo.log` into what the layouts show. */
export function pageLogOf(answer: unknown): PageLog {
  const log = answer as Answer | undefined;
  if (log?.unversioned) return { kind: "unversioned" };
  // An answer that is not a history is not "no history": it is said as unreadable.
  if (!log || !Array.isArray(log.commits))
    return { kind: "failed", message: "repo.log" };
  return {
    kind: "log",
    commits: log.commits as Commit[],
    shallow: log.shallow === true,
  };
}

/** The history of `path` while `open`; asked again for another page. */
export function usePageLog(path: string | null, open: boolean): PageLog {
  const call = useOptionalCall();
  const [state, setState] = useState<{ path: string | null; log: PageLog }>({
    path: null,
    log: { kind: "pending" },
  });
  useEffect(() => {
    if (!call || !open || !path) return;
    let alive = true;
    call("repo.log", { path }).then(
      (result) => {
        if (!alive) return;
        setState({
          path,
          log: result.ok
            ? pageLogOf(result.result)
            : {
                kind: "failed",
                message: "denied" in result ? result.denied : result.error,
              },
        });
      },
      (caught: unknown) => {
        if (alive)
          setState({
            path,
            log: {
              kind: "failed",
              message:
                caught instanceof Error ? caught.message : String(caught),
            },
          });
      },
    );
    return () => {
      alive = false;
    };
  }, [call, path, open]);
  // The answer for another page never stands while this one loads.
  return state.path === path ? state.log : { kind: "pending" };
}
