import type { CSSProperties } from "react";
import { Icon, Badge, Button, Meter } from "@facet-tools/ui";

import { useText } from "../text";
import { noop, useLifecycleLabel } from "./shared";

export type MotionRow = {
  id: string;
  summary: string;
  lifecycle: string;
  proven: number;
  scenarios: number;
  anchors: number;
};

const ROW_H = 64;

/** A list row that opens into the record: the record grows out of the row's
 * place (clip from the row's band to the full panel), the list recedes into depth. */

export function FlightDemo({
  rows,
  opened,
  reduced,
  onOpen = noop,
  onClose = noop,
}: {
  rows: MotionRow[];
  opened: number | null;
  reduced?: boolean;
  onOpen?: (i: number) => void;
  onClose?: () => void;
}) {
  const row = opened == null ? null : rows[opened];
  const top = opened == null ? 0 : 52 + opened * ROW_H;
  const { t } = useText();
  const lifecycleLabel = useLifecycleLabel();
  return (
    <div className="t-d-motion" data-motion={reduced ? "reduced" : "full"}>
      <div
        className="t-d-motion__stage"
        style={
          {
            "--atlas-plugins-from-top": `${top}px`,
            "--atlas-plugins-from-height": `${ROW_H}px`,
          } as CSSProperties
        }
      >
        <div className="t-d-motion__list t-depth" data-depth={row ? "2" : "0"}>
          <div className="t-d-motion__listhead">
            <span className="t-label">
              {t("ui.screens-plugins.motion-records-navigation-atlas")}
            </span>
            <span className="t-meta">{rows.length}</span>
          </div>
          {rows.map((r, i) => (
            <button
              key={r.id}
              type="button"
              className="t-d-motion__row"
              aria-pressed={opened === i}
              onClick={() => onOpen(i)}
            >
              <span className="t-d-lc" data-lc={r.lifecycle} aria-hidden="true" />
              <span className="t-stack" style={{ gap: 2, minWidth: 0, flex: 1 }}>
                <span className="t-mono t-wrap">{r.id.split("/").pop()}</span>
                <span className="t-meta t-ellipsis">
                  <span className="t-mono">{r.id.split("/").slice(0, 2).join(" › ")}</span>
                  <span className="t-d-motion__summary"> — {r.summary}</span>
                </span>
              </span>
              <span
                className="t-d-motion__proof t-mono"
                data-full={r.proven === r.scenarios || undefined}
              >
                {r.proven}/{r.scenarios}
              </span>
            </button>
          ))}
        </div>
        {row ? (
          <article
            className="t-d-flight"
            aria-label={t("ui.screens-plugins.motion-record-id", { id: row.id })}
          >
            <header className="t-row t-row--between">
              <Button size="small" variant="quiet" icon="back" onClick={onClose}>
                {t("ui.screens-plugins.motion-back")}
              </Button>
              <Badge tone="ok">{lifecycleLabel(row.lifecycle)}</Badge>
            </header>
            <span className="t-meta t-mono">{row.id.split("/").slice(0, 2).join(" › ")}</span>
            <h2 className="t-d-flight__title t-mono">{row.id.split("/").pop()}</h2>
            <p className="t-ink2">{row.summary}</p>
            <div className="t-d-flight__stats t-stagger">
              <CountUp value={row.scenarios} label={t("ui.screens-plugins.motion-promises")} />
              <CountUp
                value={row.proven}
                label={t("ui.screens-plugins.motion-test-named")}
                tone="ok"
              />
              <CountUp value={row.anchors} label={t("ui.screens-plugins.motion-anchors")} />
            </div>
            <Meter
              value={row.scenarios ? row.proven / row.scenarios : null}
              label={t("ui.screens-plugins.motion-share-test-named")}
              tone="ok"
            />
          </article>
        ) : null}
      </div>
    </div>
  );
}

/** List rows enter with 24 ms between them, at most eight steps. `run` restarts it. */
export function StaggerDemo({
  rows,
  run,
  reduced,
}: {
  rows: MotionRow[];
  run: number;
  reduced?: boolean;
}) {
  const { t } = useText();
  return (
    <div className="t-d-motion" data-motion={reduced ? "reduced" : "full"}>
      <ul
        key={run}
        className="t-d-motion__stagger t-stagger"
        aria-label={t("ui.screens-plugins.motion-staggered-list")}
      >
        {rows.map((r, i) => (
          <li key={r.id} className="t-d-motion__srow">
            <span className="t-d-lc" data-lc={r.lifecycle} aria-hidden="true" />
            <span className="t-mono t-wrap">{r.id}</span>
            <span className="t-spacer" />
            <span className="t-meta">
              {t("ui.screens-plugins.motion-ms-ms", { ms: i < 8 ? i * 24 : 168 })}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** A number counting up once on first appearance, in pure CSS (registered integer property). */
export function CountUp({
  value,
  label,
  tone,
  suffix,
}: {
  value: number;
  label: string;
  tone?: "ok" | "warn";
  suffix?: string;
}) {
  return (
    <div className="t-d-count" aria-label={`${label}: ${value}${suffix ?? ""}`}>
      <span
        className={tone ? `t-d-count__n t-${tone}` : "t-d-count__n"}
        style={{ "--atlas-plugins-n": value } as CSSProperties}
        aria-hidden="true"
        data-suffix={suffix ?? ""}
      />
      <span className="t-d-count__fallback">{value}</span>
      <span className="t-stat__label">{label}</span>
    </div>
  );
}

export function CountUpBoard({
  figures,
  run,
}: {
  figures: { value: number; label: string; tone?: "ok" | "warn"; suffix?: string }[];
  run: number;
}) {
  return (
    <div key={run} className="t-d-countboard t-stagger">
      {figures.map((f) => (
        <div key={f.label} className="t-d-countboard__tile">
          <CountUp {...f} />
        </div>
      ))}
    </div>
  );
}

/** The same flight and stagger under reduced motion: cross-fades only, no movement, no blur. */
export function ReducedMotionDemo({
  rows,
  opened,
  onOpen,
  onClose,
}: {
  rows: MotionRow[];
  opened: number | null;
  onOpen?: (i: number) => void;
  onClose?: () => void;
}) {
  const { t } = useText();
  return (
    <div className="t-d-motion__pair">
      <div className="t-stack" style={{ gap: 8 }}>
        <span className="t-label t-row" style={{ gap: 6 }}>
          <Icon name="eye" size={12} />{" "}
          {t("ui.screens-plugins.motion-prefers-reduced-motion-reduce")}
        </span>
        <FlightDemo rows={rows} opened={opened} reduced onOpen={onOpen} onClose={onClose} />
      </div>
      <StaggerDemo rows={rows.slice(0, 6)} run={0} reduced />
    </div>
  );
}
