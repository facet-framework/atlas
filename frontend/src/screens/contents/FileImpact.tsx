/** One source file: what it carries, which tests raise the alarm when it
 * breaks, and what depends on it further along. */

import type { CSSProperties } from "react";
import { Badge, EmptyState } from "@facet-tools/ui";

import { useText } from "../text";
import { nameClass, useNames } from "../names";
import { KindFrame, PathRef, RecordRef } from "./frame";

export type FileImpactRecordView = {
  id: string;
  slug: string;
  domain: string;
  lifecycle?: "planned" | "deprecated";
  scenarios: number;
  untested: number;
};

export type FileImpactIndirectView = {
  id: string;
  slug: string;
  domain: string;
  lifecycle?: "planned" | "deprecated";
  via: string;
};

export type FileImpactView = {
  path: string;
  direct: FileImpactRecordView[];
  /** Records anchored in the file that do not count as its features. */
  uncounted: string[];
  indirect: FileImpactIndirectView[];
  scenarios: number;
  untested: number;
  alarms: { file: string; tests: number }[];
};

export type FileImpactPageProps = {
  impact: FileImpactView;
  onFiles?: () => void;
  onOpenRecord?: (id: string) => void;
};

/** Domain colours from the design system's tones, assigned in domain order. */
const DOMAIN_TONES = [
  "var(--t-intent-signal)",
  "var(--t-intent-plan)",
  "var(--t-intent-ok)",
  "var(--t-intent-warn)",
  "var(--t-intent-bad)",
  "color-mix(in srgb, var(--t-intent-signal) 50%, var(--t-intent-ok))",
  "color-mix(in srgb, var(--t-intent-plan) 50%, var(--t-intent-warn))",
  "var(--t-fg-secondary)",
];

const FILE_W = 180;
const COL_W = 260;
const GAP = 72;
const ROW = 64;
const HEAD = 32;
const X_DIRECT = FILE_W + GAP;
const X_INDIRECT = X_DIRECT + COL_W + GAP;
/** How far a link between two rows of the indirect column swings out to their right. */
const LOOP = 40;
const WIDTH = X_INDIRECT + COL_W + LOOP + 8;

const rowY = (i: number) => HEAD + i * ROW + ROW / 2;

const curve = (x1: number, y1: number, x2: number, y2: number) => {
  const mid = (x1 + x2) / 2;
  return `M ${x1} ${y1} C ${mid} ${y1}, ${mid} ${y2}, ${x2} ${y2}`;
};

/** A link between two rows of the same column, swinging out to the right. */
const loop = (x: number, y1: number, y2: number) =>
  `M ${x} ${y1} C ${x + LOOP} ${y1}, ${x + LOOP} ${y2}, ${x} ${y2}`;

/** The lifecycle of a planned or deprecated row; an active one shows none. */
function LifecycleBadge({ lifecycle }: { lifecycle?: "planned" | "deprecated" }) {
  const { t } = useText();
  if (!lifecycle) return null;
  return (
    <Badge plain tone={lifecycle === "planned" ? "plan" : "warn"}>
      {lifecycle === "planned"
        ? t("ui.screens-contents.fileimpact-planned")
        : t("ui.screens-contents.fileimpact-deprecated")}
    </Badge>
  );
}

// @facet: registry/coverage/file-impact
// @facet-role: primary
export function FileImpactPage({ impact, onFiles, onOpenRecord }: FileImpactPageProps) {
  const { t, plural } = useText();
  const { path, direct, indirect } = impact;
  const name = path.slice(path.lastIndexOf("/") + 1);
  const domains = [...new Set([...direct, ...indirect].map((r) => r.domain))].sort();
  const tone = (domain: string) =>
    DOMAIN_TONES[Math.max(0, domains.indexOf(domain)) % DOMAIN_TONES.length];
  const at = new Map(direct.map((d, i) => [d.id, i]));
  const atIndirect = new Map(indirect.map((r, i) => [r.id, i]));
  const names = useNames();
  const slugOf = new Map([...direct, ...indirect].map((r) => [r.id, names.record(r.id) ?? r.slug]));
  const height = HEAD + Math.max(1, direct.length, indirect.length) * ROW;

  const features = plural("ui.screens-contents.fileimpact-count-features", direct.length);
  const scenarios = plural("ui.screens-contents.fileimpact-count-scenarios", impact.scenarios);
  // A clause whose count is zero is left out rather than said as "0".
  const sentence = !direct.length
    ? t("ui.screens-contents.fileimpact-file-carries-no-feature", { file: name })
    : indirect.length
      ? t("ui.screens-contents.fileimpact-file-carries-features-scenarios-indirect", {
          file: name,
          features,
          scenarios,
          indirect: plural(
            "ui.screens-contents.fileimpact-count-more-depend-indirectly",
            indirect.length,
          ),
        })
      : t("ui.screens-contents.fileimpact-file-carries-features-scenarios", {
          file: name,
          features,
          scenarios,
        });
  const alarmTests = impact.alarms.length;

  return (
    <KindFrame
      groupId="Code"
      group="Code"
      testId="file-impact-page"
      parent={{ label: t("ui.screens-contents.fileimpact-files"), onClick: onFiles }}
      kindLabel={name}
      sentence={<span data-testid="file-impact-headline">{sentence}</span>}
      lead={<span className="t-mono t-wrap">{path}</span>}
      aside={
        direct.length ? (
          <div
            className="t-raised t-pad t-stack t-c-aside t-c-impact__answer-panel"
            data-testid="file-impact-answer"
          >
            <p className="t-c-impact__answer" data-testid="file-impact-sentence">
              {[
                t("ui.screens-contents.fileimpact-deleting-here-affects-features-scenarios", {
                  features,
                  scenarios,
                }),
                impact.untested
                  ? plural(
                      "ui.screens-contents.fileimpact-count-scenarios-not-covered-test",
                      impact.untested,
                    )
                  : "",
                alarmTests
                  ? plural(
                      "ui.screens-contents.fileimpact-count-test-files-raise-alarm",
                      alarmTests,
                    )
                  : "",
                indirect.length
                  ? plural(
                      "ui.screens-contents.fileimpact-count-features-depend-indirectly",
                      indirect.length,
                    )
                  : "",
              ]
                .filter(Boolean)
                .join(" ")}
            </p>
            <span className="t-label">{t("ui.screens-contents.fileimpact-alarm-tests")}</span>
            {alarmTests ? (
              <ul
                className="t-c-plain t-stack t-c-impact__alarms"
                aria-label={t("ui.screens-contents.fileimpact-alarm-tests")}
                data-testid="file-impact-alarms"
              >
                {impact.alarms.map((a) => (
                  <li key={a.file} className="t-stack" style={{ gap: 2 }}>
                    <PathRef path={a.file} wrapAtSeparators />
                    <span className="t-meta">
                      {plural("ui.screens-contents.fileimpact-count-tests", a.tests)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="t-muted">{t("ui.screens-contents.fileimpact-no-test-named")}</p>
            )}
          </div>
        ) : undefined
      }
    >
      {direct.length === 0 ? (
        impact.uncounted.length ? (
          // Anchored records that are no features, or out of service: the
          // page names them instead of claiming nothing is anchored.
          <EmptyState
            icon="file"
            title={t("ui.screens-contents.fileimpact-no-feature-file-counts")}
            body={
              <span className="t-stack" data-testid="file-impact-uncounted">
                <span>{t("ui.screens-contents.fileimpact-anchored-here")}</span>
                {impact.uncounted.map((id) => (
                  <RecordRef key={id} id={id} onOpen={onOpenRecord} />
                ))}
              </span>
            }
          />
        ) : (
          <EmptyState
            icon="file"
            title={t("ui.screens-contents.fileimpact-no-record-anchored-file")}
          />
        )
      ) : (
        <div className="t-surface t-c-impact" data-testid="file-impact-chart">
          <div className="t-c-impact__scroll">
            <div
              className="t-c-impact__grid"
              style={
                {
                  "--atlas-impact-width": `${WIDTH}px`,
                  "--atlas-impact-height": `${height}px`,
                } as CSSProperties
              }
            >
              <svg
                className="t-c-impact__edges"
                data-testid="file-impact-edges"
                width={WIDTH}
                height={height}
                viewBox={`0 0 ${WIDTH} ${height}`}
                aria-hidden="true"
              >
                {direct.map((d, i) => (
                  <path
                    key={`f>${d.id}`}
                    data-edge={`>${d.id}`}
                    d={curve(FILE_W, rowY(0), X_DIRECT, rowY(i))}
                    style={{ stroke: tone(d.domain) }}
                  />
                ))}
                {/* Each dependent hangs on the row it depends on: an anchored
                    feature across the gap, or another dependent in its own column. */}
                {indirect.map((r, i) => (
                  <path
                    key={`${r.via}>${r.id}`}
                    data-edge={`${r.via}>${r.id}`}
                    d={
                      at.has(r.via)
                        ? curve(X_DIRECT + COL_W, rowY(at.get(r.via)!), X_INDIRECT, rowY(i))
                        : loop(X_INDIRECT + COL_W, rowY(atIndirect.get(r.via) ?? 0), rowY(i))
                    }
                    style={{ stroke: tone(r.domain) }}
                  />
                ))}
              </svg>
              <div
                className="t-c-impact__col"
                style={{ left: 0, "--atlas-impact-column": `${FILE_W}px` } as CSSProperties}
              >
                <span className="t-label t-c-impact__head">
                  {t("ui.screens-contents.fileimpact-file")}
                </span>
                <div className="t-c-impact__file" data-testid="file-impact-file">
                  <PathRef path={name} />
                </div>
              </div>
              <div
                className="t-c-impact__col"
                style={{ left: X_DIRECT, "--atlas-impact-column": `${COL_W}px` } as CSSProperties}
              >
                <span className="t-label t-c-impact__head">{features}</span>
                <ul
                  className="t-c-plain"
                  aria-label={t("ui.screens-contents.fileimpact-features-file")}
                  data-testid="file-impact-direct"
                >
                  {direct.map((d) => (
                    <li key={d.id} className="t-c-impact__item" data-testid="file-impact-record">
                      <button
                        type="button"
                        className="t-c-impact__row"
                        title={d.id}
                        onClick={() => onOpenRecord?.(d.id)}
                      >
                        <span className="t-dot" style={{ background: tone(d.domain) }} />
                        <span className="t-c-impact__text">
                          <span className="t-c-impact__title">
                            <ImpactName id={d.id} slug={d.slug} />
                            <LifecycleBadge lifecycle={d.lifecycle} />
                          </span>
                          <span className="t-meta">
                            {plural("ui.screens-contents.fileimpact-count-scenarios", d.scenarios)}
                          </span>
                          {/* Its own line, so the count is never cut off. */}
                          {d.untested ? (
                            <span className="t-meta">
                              {plural(
                                "ui.screens-contents.fileimpact-count-not-covered-test",
                                d.untested,
                              )}
                            </span>
                          ) : null}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
              <div
                className="t-c-impact__col"
                style={{ left: X_INDIRECT, "--atlas-impact-column": `${COL_W}px` } as CSSProperties}
              >
                <span className="t-label t-c-impact__head">
                  {t("ui.screens-contents.fileimpact-depend-indirectly")}
                </span>
                {indirect.length ? (
                  <ul
                    className="t-c-plain"
                    aria-label={t("ui.screens-contents.fileimpact-depend-indirectly")}
                    data-testid="file-impact-indirect"
                  >
                    {indirect.map((r) => (
                      <li
                        key={r.id}
                        className="t-c-impact__item"
                        data-testid="file-impact-dependent"
                      >
                        <button
                          type="button"
                          className="t-c-impact__row"
                          title={r.id}
                          onClick={() => onOpenRecord?.(r.id)}
                        >
                          <span className="t-dot" style={{ background: tone(r.domain) }} />
                          <span className="t-c-impact__text">
                            <span className="t-c-impact__title">
                              <ImpactName id={r.id} slug={r.slug} />
                              <LifecycleBadge lifecycle={r.lifecycle} />
                            </span>
                            <span className="t-meta">
                              {t("ui.screens-contents.fileimpact-via-record", {
                                record: slugOf.get(r.via) ?? r.via,
                              })}
                            </span>
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="t-muted t-c-impact__none">
                    {t("ui.screens-contents.fileimpact-none")}
                  </p>
                )}
              </div>
            </div>
          </div>
          <ul
            className="t-c-plain t-chart-legend t-c-impact__legend"
            aria-label={t("ui.screens-contents.fileimpact-areas")}
          >
            {domains.map((d) => (
              <li key={d} className="t-row" style={{ gap: 6 }}>
                <span className="t-chart-legend__swatch" style={{ background: tone(d) }} />
                <span className="t-mono">{d}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </KindFrame>
  );
}

/** A record's name in the impact columns: its declared label, else its slug. */
function ImpactName({ id, slug }: { id: string; slug: string }) {
  const label = useNames().record(id);
  return <span className={nameClass(label, "t-c-impact__name")}>{label ?? slug}</span>;
}
