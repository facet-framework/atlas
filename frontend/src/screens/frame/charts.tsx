/** Small inline-SVG charts used by the group A pages. They draw only what they
 * are given; an unmeasured value renders as a dash, never as a zero. */

import type { ReactNode } from "react";
import { CheckGlyph, useConfirmedText } from "../records/ConfirmedMark";
import { useText, type FacetText } from "../text";
import type { CalibrationView, TestMix, TrendPoint } from "./model";

/** Share in whole percent, or `null` when there is no denominator. */
export function pct(part: number, whole: number): number | null {
  if (!whole) return null;
  return part === whole ? 100 : Math.floor((part / whole) * 100);
}

/** A share as text in the active language, or a dash when it was not measured. */
export const pctText = (p: number | null, t: FacetText["t"]) =>
  p == null ? "—" : t("ui.screens-frame.charts-value", { value: p });

/** Tone for a proven share: green when complete, amber when open, plan when unmeasured. */
export function shareTone(p: number | null): "ok" | "warn" | "plan" {
  if (p == null) return "plan";
  return p === 100 ? "ok" : "warn";
}

/** Colour of a proven share as a mix of the state colours (CSS only, never hard-coded). */
export function shareFill(p: number | null): string {
  if (p == null) return "var(--t-fg-faint)";
  const ok = Math.max(0, Math.min(100, (p - 50) * 2));
  return `color-mix(in srgb, var(--t-intent-ok) ${ok}%, var(--t-intent-warn))`;
}

/** Trend --------------------------------------------------------------------------- */

export function TrendChart({
  points,
  width = 900,
  height = 150,
  label,
}: {
  points: TrendPoint[];
  width?: number;
  height?: number;
  label: string;
}) {
  const { t } = useText();
  if (points.length < 2) {
    return (
      <p className="t-meta" data-testid="trend-empty">
        {t("ui.screens-frame.charts-too-few-weeks-trend")}
      </p>
    );
  }
  const max = Math.max(...points.map((p) => p.scenarios));
  const x = (i: number) => (i / (points.length - 1)) * (width - 8) + 4;
  const y = (v: number) => height - 18 - (v / max) * (height - 30);
  const line = (k: "scenarios" | "proven") =>
    points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p[k]).toFixed(1)}`).join(" ");
  const area = `${line("proven")} L${x(points.length - 1)},${height - 18} L${x(0)},${height - 18} Z`;
  const last = points[points.length - 1];
  return (
    <svg
      className="t-a-chart t-a-chart--bars"
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={label}
    >
      <line x1="0" x2={width} y1={height - 18} y2={height - 18} className="t-a-chart__axis" />
      <path d={area} className="t-a-chart__area" />
      <path d={line("scenarios")} className="t-a-chart__line t-a-chart__line--muted" />
      <path d={line("proven")} className="t-a-chart__line" />
      <circle cx={x(points.length - 1)} cy={y(last.proven)} r="3.5" className="t-a-chart__dot" />
      <text x="4" y={height - 4} className="t-a-chart__tick">
        {points[0].date}
      </text>
      <text x={width - 4} y={height - 4} textAnchor="end" className="t-a-chart__tick">
        {last.date}
      </text>
    </svg>
  );
}

/** Calibration band ----------------------------------------------------------------- */

/** The registry's calibration metrics the dictionary names; any other metric keeps the label it came with. */
const CALIBRATION_TEXT = {
  "scenarios per record": "ui.screens-frame.charts-scenarios-per-record",
  "records per capability": "ui.screens-frame.charts-records-per-capability",
  "capabilities per domain": "ui.screens-frame.charts-capabilities-per-area",
  "records per anchored file": "ui.screens-frame.charts-records-per-anchored-file",
} as const;

function calibrationLabel(m: { key: string; label: string }, t: FacetText["t"]): string {
  const key = CALIBRATION_TEXT[m.key as keyof typeof CALIBRATION_TEXT];
  return key ? t(key) : m.label;
}

/** Range line min–max, the band low–high, the median tick, outliers on each side. */
export function BandChart({ m }: { m: CalibrationView }) {
  const { t, number: nf } = useText();
  const w = 300;
  const lo = Math.min(m.min, m.low, m.median);
  const hi = Math.max(m.max, m.high, m.median);
  const span = Math.max(1, hi - lo);
  const x = (v: number) => 8 + ((v - lo) / span) * (w - 16);
  return (
    <div className="t-a-band" data-testid={`band-${m.key}`}>
      <div className="t-row t-row--between">
        <span className="t-a-band__label">{calibrationLabel(m, t)}</span>
        <span className="t-meta">
          {t("ui.screens-frame.charts-median")} {nf(m.median)} {t("ui.screens-frame.charts-n")}{" "}
          {nf(m.samples)}
        </span>
      </div>
      <svg
        viewBox={`0 0 ${w} 34`}
        className="t-a-band__svg"
        role="img"
        aria-label={t("ui.screens-frame.charts-label-band-low-high-median-median", {
          label: calibrationLabel(m, t),
          low: m.low,
          high: m.high,
          median: m.median,
        })}
      >
        <line x1={x(m.min)} x2={x(m.max)} y1="14" y2="14" className="t-a-band__range" />
        <rect
          x={x(m.low)}
          y="7"
          width={Math.max(3, x(m.high) - x(m.low))}
          height="14"
          rx="3"
          className="t-a-band__band"
        />
        <line x1={x(m.median)} x2={x(m.median)} y1="3" y2="25" className="t-a-band__median" />
        <text x={x(m.min)} y="33" className="t-a-chart__tick">
          {m.min}
        </text>
        <text x={x(m.max)} y="33" textAnchor="end" className="t-a-chart__tick">
          {m.max}
        </text>
      </svg>
      <div className="t-row t-meta" style={{ gap: 12 }}>
        <span>{t("ui.screens-frame.charts-band-low-high", { low: m.low, high: m.high })}</span>
        <span className={m.below ? "t-warn" : undefined}>
          {t("ui.screens-frame.charts-count-below", { count: m.below })}
        </span>
        <span className={m.above ? "t-warn" : undefined}>
          {t("ui.screens-frame.charts-count-above", { count: m.above })}
        </span>
      </div>
    </div>
  );
}

/** Ring ----------------------------------------------------------------------------- */

export function Ring({
  value,
  size = 64,
  label,
  children,
}: {
  value: number | null;
  size?: number;
  label: string;
  children?: ReactNode;
}) {
  const { t } = useText();
  const r = size / 2 - 5;
  const c = 2 * Math.PI * r;
  const v = value == null ? 0 : Math.max(0, Math.min(100, value));
  return (
    <span className="t-a-ring" style={{ width: size, height: size }}>
      <svg
        viewBox={`0 0 ${size} ${size}`}
        width={size}
        height={size}
        role="img"
        aria-label={`${label}: ${pctText(value, t)}`}
      >
        <circle cx={size / 2} cy={size / 2} r={r} className="t-a-ring__track" />
        {value != null ? (
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            className="t-a-ring__value"
            style={{ stroke: shareFill(value) }}
            strokeDasharray={`${(v / 100) * c} ${c}`}
            transform={`rotate(-90 ${size / 2} ${size / 2})`}
          />
        ) : null}
      </svg>
      <span className="t-a-ring__in" data-small={size < 56 || undefined}>
        {children ?? (size < 56 ? (value == null ? "—" : value) : pctText(value, t))}
      </span>
    </span>
  );
}

/** Test pyramid ----------------------------------------------------------------------- */

export function Pyramid({ mix }: { mix: TestMix | null }) {
  const { t, number: nf } = useText();
  const layers: [string, number | null][] = [
    ["E2E", mix ? mix.e2e : null],
    ["Integration", mix ? mix.integration : null],
    ["Unit", mix ? mix.unit : null],
  ];
  const total = mix ? mix.e2e + mix.integration + mix.unit : 0;
  return (
    <div className="t-a-pyramid" role="list" aria-label={t("ui.screens-frame.charts-tests-kind")}>
      {layers.map(([k, v], i) => (
        <div
          key={k}
          role="listitem"
          className="t-a-pyramid__layer"
          style={{ width: `${46 + i * 27}%` }}
        >
          <span>{k}</span>
          <b className="t-num">{v == null ? "—" : nf(v)}</b>
          <span className="t-meta">
            {v == null ? t("ui.screens-frame.charts-not-measured") : pctText(pct(v, total), t)}
          </span>
        </div>
      ))}
    </div>
  );
}

/** Proof mosaic ------------------------------------------------------------------------ */

/** One cell per scenario: filled when a test proves it, hollow when it is
 * open, with a check where the owner confirmed it. */
export function Mosaic({
  cells,
  checks,
  label,
  size = 9,
}: {
  cells: boolean[];
  /** Per cell, in the same order: the owner confirmed it. */
  checks?: readonly boolean[];
  label: string;
  size?: number;
}) {
  const { t } = useText();
  const confirmedText = useConfirmedText();
  const open = cells.filter((c) => !c).length;
  const confirmed = checks?.filter(Boolean).length ?? 0;
  return (
    <span
      className="t-a-mosaic"
      role="img"
      aria-label={`${t("ui.screens-frame.charts-label-proven-total-test-named", {
        label,
        proven: cells.length - open,
        total: cells.length,
      })}${confirmed ? ` · ${confirmedText.count(confirmed)}` : ""}`}
      style={{ ["--atlas-cell" as string]: `${size}px` }}
    >
      {cells.map((c, i) => (
        <i key={i} data-proven={c || undefined} data-confirmed={checks?.[i] || undefined}>
          {checks?.[i] ? <CheckGlyph /> : null}
        </i>
      ))}
    </span>
  );
}

/** Stacked bar -------------------------------------------------------------------------- */

export function StackBar({
  parts,
  label,
}: {
  parts: { key: string; label: string; value: number; tone: string }[];
  label: string;
}) {
  const total = parts.reduce((a, p) => a + p.value, 0);
  return (
    <div
      className="t-a-stack"
      role="img"
      aria-label={`${label}: ${parts.map((p) => `${p.label} ${p.value}`).join(", ")}`}
    >
      {parts.map((p) => (
        <span key={p.key} style={{ flexGrow: total ? p.value / total : 0, background: p.tone }} />
      ))}
    </div>
  );
}
