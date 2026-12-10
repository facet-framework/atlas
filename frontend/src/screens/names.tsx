/** Declared display names (`label`) of records and scenarios, for screens whose
 * view models carry only ids. The id stays the address; the name is what a
 * reader sees where the id stood. Without a provider every lookup comes back
 * empty, and the screen shows the id as before. */

import { createContext, useContext, type ReactNode } from "react";

export type Names = {
  /** The record's declared label, if it has one. */
  record: (id: string) => string | undefined;
  /** The declared label of a record's scenario, if it has one. */
  scenario: (record: string, id: string) => string | undefined;
};

const NONE: Names = { record: () => undefined, scenario: () => undefined };

const NamesContext = createContext<Names>(NONE);

export function NamesProvider({ names, children }: { names: Names; children: ReactNode }) {
  return <NamesContext.Provider value={names}>{children}</NamesContext.Provider>;
}

export function useNames(): Names {
  return useContext(NamesContext);
}

/** Orders two names as a reader reads them in `locale`: a letter with an
 * umlaut beside its base letter, capitals among lower case. Equal names compare as 0; callers break the tie. */
export function compareNames(a: string, b: string, locale?: string): number {
  return a.localeCompare(b, locale, { sensitivity: "base" });
}

/** The class of a name where an id stood: a label reads as words, an id stays monospace. */
export function nameClass(label: string | undefined | null, rest = ""): string | undefined {
  const out = (label ? rest : `t-mono ${rest}`).trim();
  return out || undefined;
}

// @facet: registry/records/record-reading
// @facet-role: related
/** A record id as a reader sees it: its declared label, else the id in monospace. */
export function RecordName({ id, className = "" }: { id: string; className?: string }) {
  const label = useNames().record(id);
  return <span className={nameClass(label, className)}>{label ?? id}</span>;
}

/** A scenario id as a reader sees it: its declared label, else the id in monospace. */
export function ScenarioName({
  record,
  id,
  className = "",
}: {
  record: string;
  id: string;
  className?: string;
}) {
  const label = useNames().scenario(record, id);
  return <span className={nameClass(label, className)}>{label ?? id}</span>;
}
