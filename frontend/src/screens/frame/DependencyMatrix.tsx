import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Segment, reducedMotion } from "@facet-tools/ui";

import { useText } from "../text";
import {
  boundaryFigures,
  dependencyMatrix,
  teamsOf,
  unlistedDependencies,
  type MatrixAxis,
  type MatrixGroup,
} from "./dependencies";
import type { DomainView, FeatureView } from "./model";

/** Above this many groups the column labels stand upright to save width. */
const ROTATE_FROM = 5;

/** The open cell, by group ids rather than positions: a group added or removed
 * elsewhere in the order must not move the selection onto another pair. */
type Pick = { axis: MatrixAxis; rowId: string | null; colId: string | null };

/** Who depends on whom: rows provide, columns depend on them. The diagonal is
 * work inside one group; every other filled cell crosses a boundary. When every
 * feature belongs to one team, a team matrix would be a single cell: the view
 * opens on domains, leaves the team count out of its headline and says so in
 * words when the reader picks Teams. */

// @facet: registry/coverage/dependency-matrix
// @facet-role: primary
export function DependencyMatrix({
  domains,
  features,
  knownRecordIds,
  onOpenRecord,
}: {
  domains: DomainView[];
  /** The records the matrix counts: those the Product page shows. */
  features: FeatureView[];
  /** Every record of the registry; a dependency on an id outside it is counted
   * as unlisted. Defaults to `features`. */
  knownRecordIds?: readonly string[];
  onOpenRecord?: (id: string) => void;
}) {
  const { t, plural } = useText();
  const listId = useId();
  const listRef = useRef<HTMLElement>(null);
  const teams = useMemo(() => teamsOf(features), [features]);
  const oneTeam = teams.length < 2;
  // Until the reader chooses, the axis follows the data.
  const [chosen, setChosen] = useState<MatrixAxis | null>(null);
  const axis: MatrixAxis = chosen ?? (oneTeam ? "domain" : "team");
  const [picked, setPicked] = useState<Pick | null>(null);
  const order = useMemo(() => domains.map((d) => d.id), [domains]);
  const matrix = useMemo(() => dependencyMatrix(features, axis, order), [features, axis, order]);
  const figures = useMemo(() => boundaryFigures(features), [features]);
  const unlisted = useMemo(
    () => unlistedDependencies(features, knownRecordIds ?? features.map((feature) => feature.id)),
    [features, knownRecordIds],
  );
  const n = matrix.groups.length;

  // Resolve the pick against this render's groups; a vanished pair or an
  // emptied cell closes it.
  const index = (id: string | null) => matrix.groups.findIndex((g) => g.id === id);
  const row = picked && picked.axis === axis ? index(picked.rowId) : -1;
  const col = picked && picked.axis === axis ? index(picked.colId) : -1;
  const edges = row >= 0 && col >= 0 ? matrix.cells[row][col] : [];
  const tableShown = !(axis === "team" && oneTeam);
  const open = tableShown && edges.length > 0;
  const openKey = open ? `${axis}|${picked!.rowId}|${picked!.colId}` : null;

  useEffect(() => {
    if (!openKey) return;
    listRef.current?.scrollIntoView?.({
      block: "nearest",
      behavior: reducedMotion() ? "auto" : "smooth",
    });
  }, [openKey]);

  const label = (g: MatrixGroup) =>
    g.id === null
      ? t("ui.screens-frame.dependencymatrix-no-team")
      : axis === "domain"
        ? (domains.find((d) => d.id === g.id)?.title ?? g.id)
        : g.id;
  const cellName = (r: number, c: number, count: number) =>
    t("ui.screens-frame.dependencymatrix-column-depends-row-edges", {
      column: label(matrix.groups[c]),
      row: label(matrix.groups[r]),
      edges: count,
    });

  return (
    <div className="t-a-depm" data-testid="dependency-matrix" data-axis={axis}>
      <div className="t-a-depm__head">
        <div className="t-stack" style={{ gap: 4 }}>
          <p className="t-lead" data-testid="dependency-matrix-headline">
            {oneTeam ? null : (
              <>
                {plural(
                  "ui.screens-frame.dependencymatrix-count-dependencies-run-between-teams",
                  figures.acrossTeams,
                )}
                {", "}
              </>
            )}
            {plural(
              "ui.screens-frame.dependencymatrix-count-features-carry-features-another",
              figures.carriedAcrossDomains,
            )}
          </p>
          {unlisted ? (
            <p className="t-meta" data-testid="dependency-matrix-unlisted">
              {plural(
                "ui.screens-frame.dependencymatrix-count-dependencies-point-records-outside",
                unlisted,
              )}
            </p>
          ) : null}
        </div>
        <Segment
          label={t("ui.screens-frame.dependencymatrix-group")}
          value={axis}
          options={[
            { value: "team", label: t("ui.screens-frame.dependencymatrix-teams"), icon: "team" },
            {
              value: "domain",
              label: t("ui.screens-frame.dependencymatrix-domains"),
              icon: "layers",
            },
          ]}
          onValueChange={(v) => setChosen(v)}
        />
      </div>

      {!tableShown ? (
        <div className="t-a-depm__one" data-testid="dependency-matrix-one-team">
          <p className="t-lead">
            {!teams[0]
              ? t("ui.screens-frame.dependencymatrix-no-feature-names-its-team")
              : plural(
                  "ui.screens-frame.dependencymatrix-all-count-features-belong-one-team",
                  features.length,
                  {
                    team: teams[0],
                  },
                )}
          </p>
          <p className="t-meta">
            {t("ui.screens-frame.dependencymatrix-domains-show-which-parts-product-depend")}
          </p>
        </div>
      ) : (
        <div className="t-a-depm__scroll" data-testid="dependency-matrix-scroll">
          <table
            className="t-a-depm__table"
            data-rotated={n > ROTATE_FROM || undefined}
            aria-label={t("ui.screens-frame.dependencymatrix-dependencies")}
          >
            <thead>
              <tr>
                <th scope="col" className="t-a-depm__corner">
                  <span className="t-meta t-a-depm__cols">
                    {t("ui.screens-frame.dependencymatrix-depends")}
                  </span>
                  <span className="t-meta t-a-depm__rows">
                    {t("ui.screens-frame.dependencymatrix-provides")}
                  </span>
                </th>
                {matrix.groups.map((g, c) => (
                  <th
                    key={String(g.id)}
                    scope="col"
                    className="t-a-depm__colhead"
                    data-none={g.id === null || undefined}
                    data-testid={`dependency-matrix-col-${c}`}
                  >
                    <span>{label(g)}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {matrix.groups.map((g, r) => (
                <tr key={String(g.id)}>
                  <th
                    scope="row"
                    className="t-a-depm__rowhead"
                    data-none={g.id === null || undefined}
                    data-testid={`dependency-matrix-row-${r}`}
                  >
                    {label(g)}
                  </th>
                  {matrix.cells[r].map((cell, c) => {
                    const count = cell.length;
                    const inside = r === c;
                    const testid = `dependency-matrix-cell-${r}-${c}`;
                    if (!count)
                      return <td key={c} className="t-a-depm__cell" data-testid={testid} />;
                    const name = cellName(r, c, count);
                    const share = inside ? 0 : count / Math.max(1, matrix.maxAcross);
                    const isOpen = open && row === r && col === c;
                    return (
                      <td key={c} className="t-a-depm__cell">
                        <button
                          type="button"
                          className="t-a-depm__btn"
                          data-testid={testid}
                          data-inside={inside || undefined}
                          aria-label={name}
                          title={name}
                          aria-expanded={isOpen}
                          aria-controls={isOpen ? listId : undefined}
                          style={
                            inside
                              ? undefined
                              : {
                                  ["--atlas-depm-heat" as string]: `${Math.round(18 + 62 * share)}%`,
                                }
                          }
                          onClick={() =>
                            setPicked(
                              isOpen ? null : { axis, rowId: g.id, colId: matrix.groups[c].id },
                            )
                          }
                        >
                          {count}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {open ? (
        <section
          ref={listRef}
          id={listId}
          className="t-surface t-pad t-a-depm__edges"
          aria-label={cellName(row, col, edges.length)}
          data-testid="dependency-matrix-edges"
        >
          <h2 className="t-h3">{cellName(row, col, edges.length)}</h2>
          <ul>
            {edges.map((e) => (
              <li key={`${e.dependent.id}>${e.provider.id}`} className="t-a-depm__edge">
                <button
                  type="button"
                  className={e.dependent.label ? "t-a-depm__link" : "t-a-depm__link t-mono"}
                  onClick={() => onOpenRecord?.(e.dependent.id)}
                >
                  {e.dependent.label ?? e.dependent.id}
                </button>
                <span aria-hidden="true" className="t-muted">
                  →
                </span>
                <span className="t-sr">{t("ui.screens-frame.dependencymatrix-depends-on")}</span>
                <button
                  type="button"
                  className={e.provider.label ? "t-a-depm__link" : "t-a-depm__link t-mono"}
                  onClick={() => onOpenRecord?.(e.provider.id)}
                >
                  {e.provider.label ?? e.provider.id}
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
