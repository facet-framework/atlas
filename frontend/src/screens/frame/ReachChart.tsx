import { useLayoutEffect, useMemo, useState } from "react";
import { ListRow } from "@facet-tools/ui";
import { useText } from "../text";
import type { DomainView, FeatureView } from "./model";
import { REACH_THRESHOLD, reachModel, type ReachModel, type ReachPoint } from "./reach";

/** Drawing width before the box is measured (and in a test without layout). */
const DEFAULT_W = 960;
/** Below this width the chart draws in its own narrow proportions. */
const MIN_W = 300;
/** The bottom keeps a stacked mark at net 0 clear of the reach ticks. */
const PAD = { l: 56, r: 16, t: 20, b: 36 };
/** Room between the vertical axis and reach 0, so dots at 0 can sit side by side. */
const INSET = 24;
/** Reach ticks on the symlog axis; the axis ends at the first one past the data. */
const REACH_TICKS = [0, 1, 3, 10, 30, 100, 300, 1000, 3000];
/** How many thin-coverage features carry their name on the chart. */
const NAMED = 5;
/** How many ids the tip of a stacked mark lists before it only counts the rest. */
const TIP_IDS = 5;
const DOT_R = 5;

/** A domain's dot colour: the signal hue turned by the domain's place. */
export function domainColour(index: number, count: number): string {
  if (index < 0) return "var(--t-fg-faint)";
  const turn = Math.round((360 / Math.max(1, count)) * index);
  return `oklch(from var(--t-intent-signal) l c calc(h + ${turn}))`;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/** The lead feature's declared label, else its short name, or its full id when
 * another thin-coverage feature shares that short name. */
export function leadName(thinCoverage: ReachPoint[]): string {
  const lead = thinCoverage[0].feature;
  if (lead.label) return lead.label;
  return thinCoverage.some((p) => p !== thinCoverage[0] && p.feature.slug === lead.slug)
    ? lead.id
    : lead.slug;
}

/** Rough advance of one monospace character at the name's size. */
const CHAR_W = 7.8;
const LINE_H = 17;

export type PlacedName = {
  id: string;
  slug: string;
  x: number;
  y: number;
  anchor: "start" | "end";
  dot: [number, number];
  /** Pushed down from its dot to stay clear of another name. */
  moved: boolean;
};

/** Names under their dots, each moved down until it overlaps no name placed
 * before it; near the right edge a name runs to the left of its dot. */
export function placeNames(
  dots: { id: string; slug: string; at: [number, number] }[],
  right: number,
): PlacedName[] {
  const boxes: { l: number; r: number; t: number; b: number }[] = [];
  return dots.map(({ id, slug, at: [cx, cy] }) => {
    const w = slug.length * CHAR_W;
    const anchor = cx + 10 + w > right ? "end" : "start";
    const tx = anchor === "end" ? cx - 10 : cx + 10;
    const l = anchor === "end" ? tx - w : tx;
    const first = cy + 18;
    let ty = first;
    const hits = (t: number) =>
      boxes.some((b) => l < b.r && l + w > b.l && t - 12 < b.b && t + 4 > b.t);
    while (hits(ty)) ty += LINE_H;
    boxes.push({ l, r: l + w, t: ty - 12, b: ty + 4 });
    return { id, slug, x: tx, y: ty, anchor, dot: [cx, cy], moved: ty !== first };
  });
}

/** One mark on the chart: a single feature, or several outside the
 * thin-coverage zone that share the same reach and net exactly. */
export type ReachMark = {
  points: ReachPoint[];
  x: number;
  y: number;
  r: number;
};

/** A stacked mark grows with the root of its count, up to a cap. */
export function markRadius(count: number, cap = 14): number {
  return count <= 1 ? DOT_R : Math.min(cap, DOT_R + 2 * Math.sqrt(count - 1));
}

/** Marks for the plotted points. Features with the same reach and the same
 * net to two decimals would lie on top of each other, so outside the thin-coverage zone they
 * become one mark that carries their count; thin-coverage features stay single,
 * because each is a link. Marks of one reach that still overlap are moved
 * sideways, alternately right and left, at most `room(reach)` pixels; `cap`
 * bounds a stacked mark's radius. */
export function layoutMarks(
  points: ReachPoint[],
  x: (reach: number) => number,
  y: (net: number) => number,
  room: (reach: number) => { left: number; right: number },
  cap = 14,
): ReachMark[] {
  const stacks = new Map<string, ReachPoint[]>();
  const single: ReachPoint[][] = [];
  for (const p of points) {
    if (p.inThinCoverage) {
      single.push([p]);
      continue;
    }
    const key = `${p.reach}|${p.net.toFixed(2)}`;
    const list = stacks.get(key) ?? [];
    list.push(p);
    stacks.set(key, list);
  }
  const groups = [...stacks.values(), ...single].map((g) =>
    [...g].sort((a, b) => (a.feature.id < b.feature.id ? -1 : 1)),
  );
  // Larger marks first, so they keep their true place and small ones move aside.
  groups.sort(
    (a, b) =>
      b.length - a.length ||
      a[0].reach - b[0].reach ||
      a[0].net - b[0].net ||
      (a[0].feature.id < b[0].feature.id ? -1 : 1),
  );
  const placed: ReachMark[] = [];
  for (const g of groups) {
    const { reach, net } = g[0];
    const r = markRadius(g.length, cap);
    const cx = x(reach);
    const cy = y(net);
    const { left, right } = room(reach);
    // How far a mark at `dx` would reach into the marks already placed.
    const overlap = (dx: number) =>
      placed.reduce(
        (sum, m) => sum + Math.max(0, m.r + r + 1 - Math.hypot(m.x - (cx + dx), m.y - cy)),
        0,
      );
    // Nearest free place first, alternately right and left; when the room is
    // full, the place that overlaps least.
    let dx = 0;
    let least = overlap(0);
    for (let d = 3; least > 0 && d <= Math.max(left, right); d += 3)
      for (const c of [d, -d]) {
        if (c > right || -c > left) continue;
        const o = overlap(c);
        if (o < least) {
          least = o;
          dx = c;
        }
        if (least === 0) break;
      }
    placed.push({ points: g, x: cx + dx, y: cy, r });
  }
  return placed;
}

/** Why the thin-coverage zone holds no feature, in the reader's terms. */
export type EmptyReason =
  | { kind: "no-dependencies" }
  | { kind: "no-wide-reach"; max: number }
  | { kind: "wide-reach-without-scenarios" }
  | { kind: "median-zero" }
  | { kind: "all-covered"; count: number; median: number };

export function emptyReason(m: ReachModel): EmptyReason | null {
  if (m.thinCoverage.length || m.median == null) return null;
  // Reach is counted over every feature, plotted or not, so a hub without
  // scenarios still answers whether dependencies exist at all.
  if (m.widestReach === 0) return { kind: "no-dependencies" };
  if (m.widestReach < REACH_THRESHOLD) return { kind: "no-wide-reach", max: m.widestReach };
  const count = m.points.filter((p) => p.reach >= REACH_THRESHOLD).length;
  if (!count) return { kind: "wide-reach-without-scenarios" };
  if (m.median === 0) return { kind: "median-zero" };
  return { kind: "all-covered", count, median: m.median };
}

/** The box's width in pixels, so text on the chart keeps its size on a phone. */
function useWidth() {
  // A callback ref: the plot box appears only once there are points, and its
  // arrival must start the measurement.
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(DEFAULT_W);
  useLayoutEffect(() => {
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const w = Math.round(el.clientWidth);
      if (w > 0) setWidth(Math.max(MIN_W, w));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return [setEl, width] as const;
}

/** Who still dares to touch this: features by reach (x, symlog) and net
 * (test files per scenario, y), with the thin-coverage zone of wide reach and thin net. */
// @facet: registry/coverage/product-reach
// @facet-role: primary
export function ReachChart({
  domains,
  features,
  driftMeasured,
  onOpenRecord,
}: {
  domains: DomainView[];
  features: FeatureView[];
  /** Whether the host compared drift; without it no drift ring is drawn. */
  driftMeasured?: boolean;
  onOpenRecord?: (id: string) => void;
}) {
  const { t, plural, number } = useText();
  const m = useMemo(() => reachModel(features), [features]);
  const [active, setActive] = useState<string | null>(null);
  const [box, W] = useWidth();
  const domainIndex = (id: string) => domains.findIndex((d) => d.id === id);
  const anyFixes = m.points.some((p) => (p.feature.fixCount ?? 0) > 0);
  const net = (n: number) => number(round1(n));

  // Scales and the placement of marks depend only on the model and the width.
  const { H, x, y, xTicks, yTicks, right, marks } = useMemo(() => {
    const H = Math.round(Math.min(516, Math.max(340, W * 0.56)));
    const maxReach = Math.max(0, ...m.points.map((p) => p.reach));
    const xEnd = REACH_TICKS.find((v) => v >= Math.max(maxReach, REACH_THRESHOLD * 3)) ?? maxReach;
    const xTicks = REACH_TICKS.filter((v) => v <= xEnd);
    const maxNet = Math.max(0, ...m.points.map((p) => p.net));
    const yEnd = Math.max(2, Math.ceil(maxNet));
    const yStep = yEnd > 8 ? Math.ceil(yEnd / 6) : 1;
    const yTicks = Array.from({ length: Math.floor(yEnd / yStep) + 1 }, (_, i) => i * yStep);
    const x0 = PAD.l + INSET;
    const x = (r: number) => x0 + (Math.log10(1 + r) / Math.log10(1 + xEnd)) * (W - x0 - PAD.r);
    const y = (n: number) => H - PAD.b - (n / yEnd) * (H - PAD.t - PAD.b);
    const right = W - PAD.r;

    const marks = layoutMarks(
      m.points,
      x,
      y,
      (reach) => {
        const half = Math.min(36, (x(reach + 1) - x(reach)) / 2);
        const prev = reach > 0 ? (x(reach) - x(reach - 1)) / 2 : x(reach) - PAD.l - DOT_R;
        return {
          left: Math.max(0, Math.min(half, prev - DOT_R)),
          right: Math.max(0, half - DOT_R),
        };
      },
      W < 600 ? 11 : 14,
    );
    return { H, x, y, xTicks, yTicks, right, marks };
  }, [m, W]);
  const zone = m.median != null && m.median > 0;
  const reason = emptyReason(m);
  const markOf = (id: string) => marks.find((k) => k.points.some((p) => p.feature.id === id));

  const headline =
    m.thinCoverage.length > 0
      ? plural(
          "ui.screens-frame.reachchart-count-features-carry-threshold-more-others",
          m.thinCoverage.length,
          {
            threshold: REACH_THRESHOLD,
            lead: leadName(m.thinCoverage),
          },
        )
      : t("ui.screens-frame.reachchart-no-feature-carries-threshold-more-others", {
          threshold: REACH_THRESHOLD,
        });

  const emptyText = !reason
    ? null
    : reason.kind === "no-dependencies"
      ? t("ui.screens-frame.reachchart-no-feature-depends-another-feature-every")
      : reason.kind === "no-wide-reach"
        ? t("ui.screens-frame.reachchart-no-feature-carries-threshold-more-others-yet", {
            threshold: REACH_THRESHOLD,
            max: number(reason.max),
          })
        : reason.kind === "wide-reach-without-scenarios"
          ? t("ui.screens-frame.reachchart-every-feature-carries-threshold-more-others", {
              threshold: REACH_THRESHOLD,
            })
          : reason.kind === "median-zero"
            ? t("ui.screens-frame.reachchart-least-half-features-have-no-test")
            : plural(
                "ui.screens-frame.reachchart-all-count-features-carry-threshold-more",
                reason.count,
                {
                  threshold: REACH_THRESHOLD,
                  median: net(reason.median),
                },
              );

  const shownMark = active ? (markOf(active) ?? null) : null;
  // A declared label is set in the reading font; its width is estimated as for the id.
  const labelled = new Set(m.thinCoverage.filter((p) => p.feature.label).map((p) => p.feature.id));
  const names = useMemo(
    () =>
      placeNames(
        m.thinCoverage.slice(0, NAMED).map((p) => {
          const k = marks.find((mark) => mark.points.includes(p));
          return {
            id: p.feature.id,
            slug: p.feature.label ?? p.feature.slug,
            at: [k?.x ?? x(p.reach), k?.y ?? y(p.net)] as [number, number],
          };
        }),
        right,
      ),
    [m, marks, x, y, right],
  );
  // Thin-coverage dots last, so they are drawn on top; larger stacks first, so
  // a small mark beside one stays visible. Only thin-coverage dots are links and
  // reach the keyboard; the thin-coverage list holds the same features as text.
  const order = [...marks].sort(
    (a, b) =>
      Number(a.points[0].inThinCoverage) - Number(b.points[0].inThinCoverage) ||
      b.points.length - a.points.length,
  );

  const tip = (p: ReachPoint) =>
    t("ui.screens-frame.reachchart-id-reach-reach-test-files-per", {
      id: p.feature.label ?? p.feature.id,
      reach: number(p.reach),
      net: net(p.net),
    });
  const values = (p: ReachPoint) =>
    t("ui.screens-frame.reachchart-reach-reach-test-files-per-scenario", {
      reach: number(p.reach),
      net: net(p.net),
    });
  const colourOf = (k: ReachMark) => {
    const d = k.points[0].feature.domain;
    return k.points.every((p) => p.feature.domain === d)
      ? domainColour(domainIndex(d), domains.length)
      : "var(--t-fg-muted)";
  };

  if (!m.points.length)
    return (
      <div className="t-a-reach" data-testid="reach">
        <p className="t-muted" data-testid="reach-unmeasured">
          {t("ui.screens-frame.reachchart-no-feature-scenarios")}
        </p>
      </div>
    );

  return (
    <div className="t-a-reach" data-testid="reach">
      <h2 className="t-h3 t-a-reach__headline" data-testid="reach-headline">
        {headline}
      </h2>
      <div className="t-a-reach__body">
        <div className="t-a-reach__main">
          <div className="t-a-reach__plot" ref={box}>
            <svg
              className="t-a-reach__svg"
              width={W}
              height={H}
              viewBox={`0 0 ${W} ${H}`}
              role="group"
              aria-label={t("ui.screens-frame.reachchart-reach-net")}
              data-testid="reach-chart"
            >
              {zone ? (
                <g data-testid="reach-thin-coverage">
                  <rect
                    className="t-a-reach__thin-coverage"
                    x={x(REACH_THRESHOLD)}
                    y={y(m.median!)}
                    width={right - x(REACH_THRESHOLD)}
                    height={H - PAD.b - y(m.median!)}
                  />
                </g>
              ) : null}
              {xTicks.map((v) => (
                <g key={`x${v}`}>
                  <line className="t-a-reach__grid" x1={x(v)} x2={x(v)} y1={PAD.t} y2={H - PAD.b} />
                  <text className="t-a-reach__tick" x={x(v)} y={H - PAD.b + 30} textAnchor="middle">
                    {number(v)}
                  </text>
                </g>
              ))}
              {yTicks.map((v) => (
                <g key={`y${v}`}>
                  <line className="t-a-reach__grid" x1={PAD.l} x2={right} y1={y(v)} y2={y(v)} />
                  <text className="t-a-reach__tick" x={PAD.l - 8} y={y(v) + 4} textAnchor="end">
                    {number(v)}
                  </text>
                </g>
              ))}
              {m.median != null ? (
                <g>
                  <line
                    className="t-a-reach__median"
                    x1={PAD.l}
                    x2={right}
                    y1={y(m.median)}
                    y2={y(m.median)}
                  />
                  <text
                    className="t-a-reach__tick t-a-reach__median-label"
                    x={right - 6}
                    y={y(m.median) - 6}
                    textAnchor="end"
                    data-testid="reach-median"
                  >
                    {t("ui.screens-frame.reachchart-median-value", { value: net(m.median) })}
                  </text>
                </g>
              ) : null}
              <text
                className="t-a-reach__axis"
                transform={`translate(16 ${(PAD.t + H - PAD.b) / 2}) rotate(-90)`}
                textAnchor="middle"
              >
                {t("ui.screens-frame.reachchart-net-test-files-per-scenario")}
              </text>
              {order.map((k) => {
                const first = k.points[0];
                const f = first.feature;
                const count = k.points.length;
                const on = !!shownMark && shownMark === k;
                const thin = first.inThinCoverage;
                const enter = () => setActive(f.id);
                const leave = () =>
                  setActive((a) => (a && k.points.some((p) => p.feature.id === a) ? null : a));
                return (
                  <g
                    key={f.id}
                    className="t-a-reach__dot"
                    data-testid={count > 1 ? `reach-stack-${f.id}` : `reach-dot-${f.id}`}
                    data-count={count > 1 ? count : undefined}
                    data-thin-coverage={thin ? "true" : undefined}
                    data-active={on ? "true" : undefined}
                    role={thin ? "link" : undefined}
                    tabIndex={thin ? 0 : undefined}
                    aria-label={thin ? tip(first) : undefined}
                    aria-hidden={thin ? undefined : true}
                    onPointerEnter={enter}
                    onPointerLeave={leave}
                    onFocus={enter}
                    onBlur={leave}
                    onClick={count === 1 ? () => onOpenRecord?.(f.id) : undefined}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && count === 1) {
                        e.preventDefault();
                        onOpenRecord?.(f.id);
                      }
                    }}
                  >
                    {count === 1 && driftMeasured && f.drift > 0 ? (
                      <circle
                        className="t-a-reach__drift"
                        cx={k.x}
                        cy={k.y}
                        r={9}
                        data-testid={`reach-drift-${f.id}`}
                      />
                    ) : null}
                    <circle
                      className="t-a-reach__mark"
                      cx={k.x}
                      cy={k.y}
                      r={on && count === 1 ? 7 : k.r}
                      style={{ fill: colourOf(k) }}
                    />
                    {count > 1 ? (
                      <text className="t-a-reach__count" x={k.x} y={k.y + 4} textAnchor="middle">
                        {number(count)}
                      </text>
                    ) : null}
                    {count === 1 && (f.fixCount ?? 0) > 0 ? (
                      <path
                        className="t-a-reach__fix"
                        d={`M${k.x + 9} ${k.y - 13}l4 4l-4 4l-4 -4z`}
                        data-testid={`reach-fix-${f.id}`}
                      />
                    ) : null}
                  </g>
                );
              })}
              <g aria-hidden="true">
                {names.map((n) => (
                  <g key={n.id} data-testid={`reach-name-${n.id}`}>
                    {n.moved ? (
                      <line
                        className="t-a-reach__leader"
                        x1={n.dot[0]}
                        y1={n.dot[1] + 6}
                        x2={n.x}
                        y2={n.y - 11}
                      />
                    ) : null}
                    <text
                      className="t-a-reach__name"
                      x={n.x}
                      y={n.y}
                      textAnchor={n.anchor}
                      data-named={labelled.has(n.id) ? "" : undefined}
                    >
                      {n.slug}
                    </text>
                  </g>
                ))}
              </g>
            </svg>
            {zone ? (
              <span
                className="t-a-reach__zone-label"
                aria-hidden="true"
                style={{
                  left: x(REACH_THRESHOLD),
                  width: right - x(REACH_THRESHOLD),
                  top: y(m.median!),
                  height: H - PAD.b - y(m.median!),
                }}
              >
                {t("ui.screens-frame.reachchart-lots-reach-thin-net")}
              </span>
            ) : null}
            {shownMark ? (
              <div
                className="t-raised t-a-reach__tip"
                aria-hidden="true"
                data-testid="reach-tip"
                data-side={shownMark.x > W / 2 ? "left" : "right"}
                style={{ left: shownMark.x, top: shownMark.y }}
              >
                {shownMark.points.length === 1 ? (
                  <>
                    <span className="t-mono t-wrap">{shownMark.points[0].feature.id}</span>
                    <span className="t-meta">{values(shownMark.points[0])}</span>
                  </>
                ) : (
                  <>
                    <span>
                      {plural(
                        "ui.screens-frame.reachchart-count-features-same-reach-net",
                        shownMark.points.length,
                      )}
                    </span>
                    <span className="t-meta">{values(shownMark.points[0])}</span>
                    {shownMark.points.slice(0, TIP_IDS).map((p) => (
                      <span
                        key={p.feature.id}
                        className={p.feature.label ? "t-wrap t-meta" : "t-mono t-wrap t-meta"}
                      >
                        {p.feature.label ?? p.feature.id}
                      </span>
                    ))}
                    {shownMark.points.length > TIP_IDS ? (
                      <span className="t-meta">
                        {plural(
                          "ui.screens-frame.reachchart-count-more",
                          shownMark.points.length - TIP_IDS,
                        )}
                      </span>
                    ) : null}
                  </>
                )}
              </div>
            ) : null}
          </div>
          <p className="t-a-reach__x-axis" data-testid="reach-x-axis">
            {t("ui.screens-frame.reachchart-reach-dependent-features")}
          </p>
          <div className="t-a-legend t-meta" data-testid="reach-legend">
            {domains
              .filter((d) => m.points.some((p) => p.feature.domain === d.id))
              .map((d) => (
                <span key={d.id} className="t-row" style={{ gap: 6 }}>
                  <span
                    className="t-a-reach__swatch"
                    style={{ background: domainColour(domainIndex(d.id), domains.length) }}
                  />
                  {d.title}
                </span>
              ))}
            {marks.some((k) => k.points.length > 1) ? (
              <span className="t-row" style={{ gap: 6 }} data-testid="reach-legend-stack">
                <span className="t-a-reach__stack-swatch">2</span>{" "}
                {t("ui.screens-frame.reachchart-features-same-reach-net")}
              </span>
            ) : null}
            {driftMeasured ? (
              <span className="t-row" style={{ gap: 6 }}>
                <span className="t-a-reach__ring" /> {t("ui.screens-frame.reachchart-drift")}
              </span>
            ) : null}
            {anyFixes ? (
              <span className="t-row" style={{ gap: 6 }}>
                <span className="t-a-reach__diamond" />{" "}
                {t("ui.screens-frame.reachchart-repaired-defects")}
              </span>
            ) : null}
            {m.withoutScenarios ? (
              <span data-testid="reach-without-scenarios">
                {plural("ui.screens-frame.reachchart-count-without-scenarios", m.withoutScenarios)}
              </span>
            ) : null}
          </div>
        </div>
        <aside
          className="t-a-reach__side"
          aria-label={t("ui.screens-frame.reachchart-lots-reach-thin-net")}
        >
          <h3 className="t-eyebrow">
            {t("ui.screens-frame.reachchart-lots-reach-thin-net")} · {number(m.thinCoverage.length)}
          </h3>
          {m.thinCoverage.length ? (
            <div className="t-surface t-a-list" role="list" data-testid="reach-thin-coverage-list">
              {m.thinCoverage.map((p) => (
                <div
                  key={p.feature.id}
                  role="listitem"
                  data-testid={`reach-thin-coverage-${p.feature.id}`}
                  onPointerEnter={() => setActive(p.feature.id)}
                  onPointerLeave={() => setActive(null)}
                >
                  <ListRow
                    title={
                      <span className={p.feature.label ? "t-wrap" : "t-mono t-wrap"}>
                        {p.feature.label ?? p.feature.id}
                      </span>
                    }
                    sub={values(p)}
                    onClick={() => onOpenRecord?.(p.feature.id)}
                  />
                </div>
              ))}
            </div>
          ) : (
            <p className="t-muted t-a-reach__empty" data-testid="reach-empty-reason">
              {emptyText}
            </p>
          )}
        </aside>
      </div>
    </div>
  );
}
