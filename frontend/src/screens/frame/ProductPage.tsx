import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import type { TextKey } from "../text";
import { useText } from "../text";
import { compareNames } from "../names";
import {
  Icon,
  Badge,
  Button,
  IconButton,
  Segment,
  Select,
  ListRow,
  Meter,
  Skeleton,
  DataTable,
  Pagination,
  type Column,
  type SortDir,
  Sheet,
  reducedMotion,
} from "@facet-tools/ui";

import { Mosaic, Ring, pct, pctText, shareFill } from "./charts";
import { City3D } from "./City3D";
import { DependencyMatrix } from "./DependencyMatrix";
import { STOREY_NONE, StoreyLegend } from "./StoreyLegend";
import {
  NOT_MEASURED,
  STOREY_LENS_LABEL,
  STOREY_LENS_NAMES,
  storeyCount,
  storeyCountText,
  storeyFill,
  storeyLensOptions,
  storeyLabel,
  storeyTotalText,
  type CountLens,
  type StoreyLens,
} from "./storeyLens";
import { quad, squarify, wrapLabel } from "./city";
import type { DomainView, FeatureView } from "./model";
import { LIFECYCLE } from "./parts";
import { ReachChart } from "./ReachChart";
import { useWebGL } from "./webgl";
import { WIDTH_NAMES, WIDTH_NEXT_NAMES, nextWidth, type ProductWidth } from "./productWidth";
import type { CityMode } from "./cityMode";
import { ScenarioCard, type RecordScenario } from "../records/RecordDetailsPage";
import { RecordCheck } from "../records/ConfirmedMark";
import { RecordMediaViewer } from "../records/RecordMedia";
import { RecordMediaCard, type MediaItem } from "../records/RecordMediaLayouts";

export type ProductView = "city" | "treemap" | "dependencies" | "reach" | "list";

export type ProductPageProps = {
  domains: DomainView[];
  features: FeatureView[];
  knownRecordIds?: readonly string[];
  view: ProductView;
  state?: "ready" | "loading";
  selected?: string | null;
  /** The chosen scenario of the chosen record, from a tower's storey. */
  selectedScenario?: string | null;
  /** A scenario of a record as the record page shows it, for the selection
   * beside the city; absent or null shows the record instead. */
  scenarioOf?: (record: string, scenario: string) => RecordScenario | null;
  /** A record's recordings, its own first, then its scenarios'; empty: none. */
  mediaOf?: (record: string) => MediaItem[];
  /** Creation dates the slider steps through; `index` is the shown moment. */
  time?: { dates: string[]; index: number };
  mobile?: boolean;
  /** Whether the host compared drift; the reach view draws no drift ring without it. */
  driftMeasured?: boolean;
  /** List view. */
  page?: number;
  pageSize?: number;
  sort?: { key: string; dir: SortDir };
  onView?: (v: ProductView) => void;
  onSelect?: (id: string | null, scenario?: string) => void;
  onOpenRecord?: (id: string) => void;
  /** Opens a record's page at one of its scenarios. */
  onOpenScenario?: (record: string, scenario: string) => void;
  onOpenDomain?: (id: string) => void;
  onOpenCapability?: (domain: string, capability: string) => void;
  onTime?: (index: number) => void;
  onPage?: (page: number) => void;
  onSort?: (key: string) => void;
  /** The city's least height in pixels; absent follows the window. */
  cityHeight?: number | null;
  /** `hover`: the city names only the place under the pointer and the chosen one. */
  cityNames?: "always" | "hover";
  /** Lighten the city's windows whose scenario carries media. */
  cityMedia?: boolean;
  cityLabels?: "tag" | "pin";
  /** Switches the names of every map view between always shown and shown on hover. */
  onCityNames?: (names: "always" | "hover") => void;
  storeyLens?: StoreyLens;
  onStoreyLens?: (lens: StoreyLens) => void;
  /** How wide the page may grow on a wide screen; the switch shows only with `onWidth`. */
  width?: ProductWidth;
  /** A building per capability or a tower per record, and its switch. */
  cityMode?: CityMode;
  onCityMode?: (mode: CityMode) => void;
  onWidth?: (width: ProductWidth) => void;
  storeyContentsHref?: (lens: CountLens) => string;
  onOpenStoreyContents?: (href: string) => void;
};

/** "Treemap" is the same word in every language, so it carries no text key. */
const VIEWS: {
  value: ProductView;
  label: TextKey | null;
  icon: "map" | "grid" | "board" | "network" | "table";
}[] = [
  { value: "city", label: "ui.screens-frame.productpage-city", icon: "map" },
  { value: "treemap", label: null, icon: "grid" },
  { value: "dependencies", label: "ui.screens-frame.productpage-dependencies", icon: "board" },
  { value: "reach", label: "ui.screens-frame.productpage-reach", icon: "network" },
  { value: "list", label: "ui.screens-frame.productpage-list", icon: "table" },
];

/** Steps the page's width through Standard, Wide and Max. Its name is the
 * step it goes to; its tooltip says the step it is on. It has no pressed
 * state: it steps through three widths rather than turning one on. */
function WidthSwitch({
  width,
  onWidth,
  inCity,
}: {
  width: ProductWidth;
  onWidth: (width: ProductWidth) => void;
  inCity: boolean;
}) {
  const { t } = useText();
  const next = nextWidth(width);
  return (
    <Button
      variant="quiet"
      size={inCity ? "small" : "default"}
      className="t-btn--icon t-a-width-switch"
      aria-label={t(WIDTH_NEXT_NAMES[next])}
      title={t(WIDTH_NAMES[width])}
      data-testid="product-width"
      data-width={width}
      onClick={() => onWidth(next)}
    >
      <svg
        width={inCity ? 14 : 16}
        height={inCity ? 14 : 16}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M3 12h18M7 8l-4 4 4 4M17 8l4 4-4 4" />
      </svg>
    </Button>
  );
}

/** Features that existed at the slider's moment; undated ones only appear at the end. */
export function visibleAt(features: FeatureView[], time?: { dates: string[]; index: number }) {
  if (!time || time.index >= time.dates.length - 1) return features;
  const at = time.dates[time.index];
  return features.filter((f) => f.createdAt != null && f.createdAt <= at);
}

// @facet: registry/coverage/product-city
// @facet-role: related
function countAt(feature: FeatureView, day?: string): FeatureView {
  if (!day || !feature.fixCommits) return feature;
  const fixCommits = feature.fixCommits.filter(({ date }) => date && date <= day);
  return { ...feature, fixCommits, fixCount: fixCommits.length };
}

// @facet: registry/coverage/product-city
// @facet-role: primary
// @facet: registry/coverage/product-reach
// @facet-role: related
export function ProductPage(props: ProductPageProps) {
  const {
    domains,
    state = "ready",
    time,
    mobile,
    selected,
    onView,
    onTime,
    onSelect,
    storeyLens = "tests",
  } = props;
  const { t, plural } = useText();
  // The city needs WebGL. Without it, or once it is lost, the page shows the
  // treemap in its place, whatever the link or the stored choice asked for.
  const webgl = useWebGL();
  const view: ProductView = props.view === "city" && !webgl ? "treemap" : props.view;
  const known = props.features.filter((f) => domains.some((d) => d.id === f.domain));
  // The last stop is the present: every fix counts there, dated or not.
  const day = time && time.index < time.dates.length - 1 ? time.dates[time.index] : undefined;
  const features = visibleAt(known, time).map((feature) => countAt(feature, day));
  // Reach counts taxonomy features only: a domain that only records use is not
  // part of the product's declared structure.
  const taxonomyDomains = domains.filter((d) => d.declared !== false);
  const taxonomyFeatures = features.filter((f) => taxonomyDomains.some((d) => d.id === f.domain));
  const sel = selected ? (features.find((f) => f.id === selected) ?? null) : null;
  // A tower's storey chose one of the record's scenarios: the selection shows it.
  const scenario =
    sel && view === "city" && props.cityMode === "towers" && props.selectedScenario
      ? (props.scenarioOf?.(sel.id, props.selectedScenario) ?? null)
      : null;
  const media = sel ? (props.mediaOf?.(sel.id) ?? []) : [];
  const loading = state === "loading";
  const isMap = view === "city" || view === "treemap";
  const viewOptions = VIEWS.map((v) => ({
    value: v.value,
    icon: v.icon,
    label: v.label ? t(v.label) : "Treemap",
    ...(v.value === "city" && !webgl
      ? { disabled: true, reason: t("ui.screens-frame.productpage-needs-webgl") }
      : {}),
  }));
  const rank = !sel && !mobile && !loading && isMap && storeyLens !== "tests";
  const early = !!time && time.index < time.dates.length - 1;
  const range = useRef<HTMLInputElement>(null);

  const width = props.width ?? "standard";
  // One switch for the page's width: below the city's own controls in the
  // city, beside the view's switches in every other view.
  // A step the reader chose, not one read from the stored preference, brings
  // the stage under the bars once the page has its new size: at Max the whole
  // city is in view without scrolling.
  const stage = useRef<HTMLDivElement>(null);
  // The step the reader asked for: only reaching that step scrolls, so a
  // request the page did not follow (its storage refused) cannot make a later
  // change from elsewhere scroll.
  const align = useRef<ProductWidth | null>(null);
  useEffect(() => {
    if (align.current !== width) return;
    align.current = null;
    const frame = requestAnimationFrame(() =>
      stage.current?.scrollIntoView?.({
        block: "start",
        behavior: reducedMotion() ? "auto" : "smooth",
      }),
    );
    return () => cancelAnimationFrame(frame);
  }, [width]);
  const onWidth = props.onWidth;
  const widthSwitch = onWidth ? (
    <WidthSwitch
      width={width}
      onWidth={(next) => {
        align.current = next;
        onWidth(next);
      }}
      inCity={view === "city"}
    />
  ) : null;

  // Headline figures count every record, so they agree with the top bar and the
  // overview page; a record outside the taxonomy is named, not dropped.
  const headline = (all: FeatureView[]) => {
    const featureCount = all.filter((f) => f.type === "feature").length;
    const assumptionCount = all.length - featureCount;
    const scen = all.reduce((a, f) => a + f.scenarios, 0);
    const proven = all.reduce((a, f) => a + f.proven, 0);
    return {
      title: `${plural("ui.screens-frame.productpage-count-features", featureCount)}${
        assumptionCount
          ? ` ${plural("ui.screens-frame.productpage-count-assumptions", assumptionCount)}`
          : ""
      }`,
      lead: `${t("ui.screens-frame.productpage-domains-areas-test-names-share-scenarios", {
        domains: domains.length,
        share: pctText(pct(proven, scen), t),
        scenarios: scen,
      })}${view === "list" ? ` ${t("ui.screens-frame.productpage-sorted-share-named-test-most-open")}` : ""}`,
    };
  };
  const shown = headline(visibleAt(props.features, time));
  // While the slider is back in time, the heading keeps the room of today's
  // heading: a shorter count must not pull the city and the slider upwards.
  const today = early ? headline(props.features) : null;

  return (
    <div
      className="t-page t-a-product"
      data-testid="product"
      data-view={view}
      data-width={width}
      style={
        props.cityHeight
          ? ({ "--atlas-city-min": `${props.cityHeight}px` } as CSSProperties)
          : undefined
      }
    >
      <header className="t-a-product__head">
        <div className="t-stack" style={{ gap: 6 }}>
          <span className="t-eyebrow">
            {early
              ? t("ui.screens-frame.productpage-product-date", {
                  date: time!.dates[time!.index],
                })
              : t("ui.screens-frame.productpage-product")}
          </span>
          <h1 className="t-h1 t-steady">
            {loading ? (
              t("ui.screens-frame.productpage-records")
            ) : (
              <Steady shown={shown.title} reserve={today?.title} />
            )}
          </h1>
          <p className="t-lead t-steady">
            {loading ? (
              t("ui.screens-frame.productpage-atlas-reading-registry")
            ) : (
              <Steady shown={shown.lead} reserve={today?.lead} />
            )}
          </p>
        </div>
        <div className="t-a-product__tools">
          {/* Five views do not fit one row of a phone: there they are a select. */}
          {mobile ? (
            <Select
              aria-label={t("ui.screens-frame.productpage-view")}
              value={view}
              onValueChange={(v) => onView?.(v as ProductView)}
              options={viewOptions.map((v) => ({
                value: v.value,
                label: v.reason ? `${v.label} (${v.reason})` : v.label,
                disabled: v.disabled,
              }))}
            />
          ) : (
            <Segment
              label={t("ui.screens-frame.productpage-view")}
              value={view}
              options={viewOptions}
              onValueChange={onView}
            />
          )}
          {isMap ? (
            <div className="t-a-storey-control" data-testid="storey-lens">
              <span className="t-meta">{t(STOREY_LENS_LABEL)}</span>
              <Segment
                label={t(STOREY_LENS_LABEL)}
                value={storeyLens}
                options={storeyLensOptions(t)}
                onValueChange={props.onStoreyLens}
              />
            </div>
          ) : null}
          {isMap && props.onCityNames ? (
            <IconButton
              icon="eye"
              label={t("ui.screens-frame.productpage-names-only-hover")}
              pressed={props.cityNames === "hover"}
              data-testid="names-on-hover"
              onClick={() => props.onCityNames?.(props.cityNames === "hover" ? "always" : "hover")}
            />
          ) : null}
          {view === "city" && !loading ? null : widthSwitch}
        </div>
      </header>

      {/** The selection is a column of its own beside the city, the time and the
       * strip: a long selection lengthens the page and narrows what stands
       * beside it, and never lies over it. */}
      <div
        ref={stage}
        className="t-a-product__stage"
        data-testid="product-stage"
        data-selected={sel && !mobile ? "true" : undefined}
        data-ranked={rank || undefined}
      >
        <div className="t-a-product__main" data-testid="product-main">
          <div className="t-a-product__body" data-names={props.cityNames ?? "always"}>
            <div className="t-a-product__canvas">
              {loading ? (
                <CitySkeleton />
              ) : view === "city" ? (
                <City3D
                  domains={domains}
                  features={features}
                  selected={sel?.id ?? null}
                  selectedScenario={props.selectedScenario ?? null}
                  onSelect={onSelect}
                  onOpenDomain={props.onOpenDomain}
                  onOpenCapability={props.onOpenCapability}
                  names={props.cityNames}
                  media={props.cityMedia}
                  labels={props.cityLabels}
                  lens={storeyLens}
                  extraControl={widthSwitch}
                  mode={props.cityMode}
                  onMode={props.onCityMode}
                />
              ) : view === "treemap" ? (
                <Treemap
                  domains={domains}
                  features={features}
                  selected={sel?.id ?? null}
                  onSelect={onSelect}
                  lens={storeyLens}
                />
              ) : view === "dependencies" ? (
                <DependencyMatrix
                  domains={domains}
                  features={features}
                  knownRecordIds={
                    props.knownRecordIds ?? props.features.map((feature) => feature.id)
                  }
                  onOpenRecord={props.onOpenRecord}
                />
              ) : view === "reach" ? (
                <ReachChart
                  domains={taxonomyDomains}
                  features={taxonomyFeatures}
                  driftMeasured={props.driftMeasured}
                  onOpenRecord={props.onOpenRecord}
                />
              ) : (
                <FeatureTable {...props} features={features} />
              )}
              {!loading && view === "treemap" ? (
                storeyLens === "tests" ? (
                  <Legend />
                ) : (
                  <StoreyLegend features={features} lens={storeyLens} />
                )
              ) : null}
            </div>
          </div>

          {time ? (
            <div className="t-a-time t-surface" data-testid="time">
              <Icon name="clock" size={16} />
              <label className="t-a-time__label" htmlFor="t-a-time-range">
                {t("ui.screens-frame.productpage-time")}
              </label>
              <input
                ref={range}
                id="t-a-time-range"
                className="t-a-time__range"
                type="range"
                min={0}
                max={time.dates.length - 1}
                value={time.index}
                aria-valuetext={time.dates[time.index]}
                onChange={(e) => onTime?.(Number(e.target.value))}
              />
              <span className="t-mono t-a-time__date">{time.dates[time.index]}</span>
              <span className="t-meta t-hide-mobile t-steady">
                <Steady
                  shown={t("ui.screens-frame.productpage-shown-total-records", {
                    shown: features.length,
                    total: known.length,
                  })}
                  reserve={t("ui.screens-frame.productpage-shown-total-records", {
                    shown: known.length,
                    total: known.length,
                  })}
                />
              </span>
              {/** "Today" keeps its place at today, only unseen, so the rail never changes length. */}
              <Button
                size="small"
                variant="quiet"
                icon="forward"
                className="t-a-time__today"
                data-idle={early ? undefined : "true"}
                aria-hidden={early ? undefined : true}
                tabIndex={early ? undefined : -1}
                onClick={() => {
                  onTime?.(time.dates.length - 1);
                  // The button leaves with the click; the slider keeps the focus.
                  range.current?.focus();
                }}
              >
                {t("ui.screens-frame.productpage-today")}
              </Button>
            </div>
          ) : null}

          {!loading ? (
            <DistrictStrip
              domains={domains}
              features={features}
              onOpenDomain={props.onOpenDomain}
            />
          ) : null}
        </div>
        {sel && !mobile ? (
          <div className="t-a-product__side">
            <aside
              className="t-raised t-a-product__aside t-anim-rise"
              aria-label={t("ui.screens-frame.productpage-selection")}
            >
              {scenario ? (
                <ScenarioSelection f={sel} s={scenario} {...props} />
              ) : (
                <Selection f={sel} {...props} />
              )}
            </aside>
            {media.length ? (
              <SelectionMedia
                key={sel.id}
                f={sel}
                items={media}
                scenario={props.selectedScenario ?? null}
                onOpenRecord={props.onOpenRecord}
                onOpenScenario={props.onOpenScenario}
              />
            ) : null}
          </div>
        ) : rank ? (
          <StoreyRanking {...props} features={features} lens={storeyLens} />
        ) : null}
      </div>

      {mobile ? (
        <Sheet
          open={!!sel}
          side="bottom"
          title={sel ? (sel.label ?? sel.slug) : ""}
          meta={sel?.id}
          onOpenChange={(open) => {
            if (!open) onSelect?.(null);
          }}
        >
          {sel && scenario ? (
            <ScenarioSelection f={sel} s={scenario} {...props} bare />
          ) : sel ? (
            <Selection f={sel} {...props} bare />
          ) : null}
          {sel && media.length ? (
            <SelectionMedia
              key={sel.id}
              f={sel}
              items={media}
              scenario={props.selectedScenario ?? null}
              onOpenRecord={props.onOpenRecord}
              onOpenScenario={props.onOpenScenario}
            />
          ) : null}
        </Sheet>
      ) : null}
    </div>
  );
}

/** Text that keeps the room of a reserve: both share one grid cell, the reserve
 * unseen, so the box is as large as the larger of the two. */

function Steady({ shown, reserve }: { shown: string; reserve?: string | null }) {
  return (
    <>
      <span>{shown}</span>
      {reserve != null && reserve !== shown ? (
        <span className="t-steady__reserve" aria-hidden="true">
          {reserve}
        </span>
      ) : null}
    </>
  );
}

/** Treemap and list keys -------------------------------------------------------------------------- */

function onKey(e: KeyboardEvent, run: () => void) {
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    run();
  }
}

function CitySkeleton() {
  const { t } = useText();
  return (
    <div className="t-a-city-skel" aria-busy="true" data-testid="city-loading">
      <svg
        viewBox="-200 -20 400 220"
        className="t-a-city"
        role="img"
        aria-label={t("ui.screens-frame.productpage-city-loading")}
      >
        {[0, 1, 2, 3, 4].map((i) => {
          const x = (i % 3) * 9;
          const y = Math.floor(i / 3) * 9;
          return (
            <polygon
              key={i}
              className="t-a-city__skel"
              style={{ animationDelay: `${i * 120}ms` }}
              points={quad(
                [
                  [x, y, 0],
                  [x + 7, y, 0],
                  [x + 7, y + 7, 0],
                  [x, y + 7, 0],
                ],
                10,
              )}
            />
          );
        })}
      </svg>
      <div className="t-row" style={{ gap: 12, justifyContent: "center" }}>
        <Skeleton width={120} height={10} />
        <Skeleton width={80} height={10} />
      </div>
    </div>
  );
}

function Legend() {
  const { t } = useText();
  return (
    <div className="t-a-legend t-meta" aria-label={t("ui.screens-frame.productpage-legend")}>
      <span className="t-row" style={{ gap: 6 }}>
        <span className="t-a-legend__ramp" /> {t("ui.screens-frame.productpage-test-named-50-100")}
      </span>
      <span className="t-row" style={{ gap: 6 }}>
        <span className="t-a-legend__plan" /> {t("ui.screens-frame.productpage-planned")}
      </span>
      <span className="t-row" style={{ gap: 6 }}>
        <span className="t-dot t-dot--warn" /> {t("ui.screens-frame.productpage-drift")}
      </span>
      <span data-testid="product-legend-size">
        {t("ui.screens-frame.productpage-area-scenarios")}
      </span>
    </div>
  );
}

/** A capability's name in its treemap cell, bottom-aligned and wrapped. A name
 * that does not fit the cell whole is left out; the cell's records still name
 * it in their own titles. */

function CapLabel({
  title,
  rect,
}: {
  title: string;
  rect: { x: number; y: number; w: number; h: number };
}) {
  if (rect.w <= 60) return null;
  const width = (rect.w - 10) / 6.2;
  const lines = wrapLabel(title, width);
  // A cell too small for the whole name shows none of it rather than a part.
  if (lines.length * 12 + 14 > rect.h || lines.some((l) => l.length > width)) return null;
  const x = rect.x + 6;
  const y = rect.y + rect.h - 6 - (lines.length - 1) * 12;
  return (
    <text x={x} y={y} className="t-a-treemap__cap-label">
      {lines.map((line, i) => (
        <tspan key={i} x={x} dy={i ? 12 : 0}>
          {line}
        </tspan>
      ))}
    </text>
  );
}

/** Treemap ----------------------------------------------------------------------------------------------- */

function Treemap({
  lens,
  domains,
  features,
  selected,
  onSelect,
}: {
  lens: StoreyLens;
  domains: DomainView[];
  features: FeatureView[];
  selected: string | null;
  onSelect?: (id: string | null) => void;
}) {
  const text = useText();
  const { t, number: nf } = text;
  const W = 1200;
  const H = 620;
  const weight = (f: FeatureView) => Math.max(1, f.scenarios);
  const doms = domains
    .map((d) => ({ d, fs: features.filter((f) => f.domain === d.id) }))
    .filter((x) => x.fs.length);
  const dRects = squarify(
    doms.map((x) => x.fs.reduce((a, f) => a + weight(f), 0)),
    { x: 0, y: 0, w: W, h: H },
  );
  return (
    <svg
      className="t-a-treemap"
      viewBox={`0 0 ${W} ${H}`}
      role="group"
      aria-label={t("ui.screens-frame.productpage-treemap-scenarios")}
      data-testid="treemap"
      data-dim={selected ? "true" : undefined}
    >
      {doms.map(({ d, fs }, di) => {
        const r = dRects[di];
        const inner = {
          x: r.x + 3,
          y: r.y + 22,
          w: Math.max(0, r.w - 6),
          h: Math.max(0, r.h - 25),
        };
        const caps = d.capabilities
          .map((c) => ({ c, fs: fs.filter((f) => f.capability === c.id) }))
          .filter((x) => x.fs.length);
        const cRects = squarify(
          caps.map((x) => x.fs.reduce((a, f) => a + weight(f), 0)),
          inner,
        );
        return (
          <g key={d.id}>
            <rect
              x={r.x + 1}
              y={r.y + 1}
              width={Math.max(0, r.w - 2)}
              height={Math.max(0, r.h - 2)}
              rx="8"
              className="t-a-treemap__domain"
            />
            <text x={r.x + 10} y={r.y + 16} className="t-a-treemap__label">
              {d.title} · {nf(fs.length)}
            </text>
            {caps.map(({ c, fs: cfs }, ci) => {
              const cr = cRects[ci];
              const fRects = squarify(cfs.map(weight), {
                x: cr.x + 2,
                y: cr.y + 2,
                w: Math.max(0, cr.w - 4),
                h: Math.max(0, cr.h - 4),
              });
              return (
                <g key={c.id}>
                  <rect
                    x={cr.x}
                    y={cr.y}
                    width={cr.w}
                    height={cr.h}
                    rx="5"
                    className="t-a-treemap__cap"
                  />
                  {cfs.map((f, fi) => {
                    const fr = fRects[fi];
                    const p = pct(f.proven, f.scenarios);
                    return (
                      <rect
                        key={f.id}
                        x={fr.x + 0.5}
                        y={fr.y + 0.5}
                        width={Math.max(0, fr.w - 1)}
                        height={Math.max(0, fr.h - 1)}
                        rx="2"
                        role="button"
                        tabIndex={0}
                        aria-pressed={selected === f.id}
                        aria-label={
                          lens !== "tests"
                            ? storeyLabel(f, lens, text)
                            : t("ui.screens-frame.productpage-id-share-test-named", {
                                id: f.label ?? f.id,
                                share: pctText(p, t),
                              })
                        }
                        className="t-a-treemap__cell"
                        data-selected={selected === f.id || undefined}
                        style={{
                          fill:
                            lens !== "tests"
                              ? storeyFill(f, lens)
                              : f.lifecycle === "planned"
                                ? "var(--t-intent-plan-wash)"
                                : shareFill(p),
                        }}
                        onClick={() => onSelect?.(selected === f.id ? null : f.id)}
                        onKeyDown={(e) =>
                          onKey(e, () => onSelect?.(selected === f.id ? null : f.id))
                        }
                      >
                        <title>{lens === "tests" ? f.id : storeyLabel(f, lens, text)}</title>
                      </rect>
                    );
                  })}
                  <CapLabel title={c.title} rect={cr} />
                </g>
              );
            })}
          </g>
        );
      })}
    </svg>
  );
}

/** List -------------------------------------------------------------------------------------------------- */

const LIFE_RANK = { active: 0, planned: 1, deprecated: 2 } as const;

/** Sorted by one column; equal values fall back to the id so the order never
 * looks random. The record column sorts by the name it shows. */
export function sorted(
  features: FeatureView[],
  sort?: { key: string; dir: SortDir },
  locale?: string,
) {
  if (!sort) return features;
  const val = (f: FeatureView): string | number => {
    switch (sort.key) {
      case "proven":
        return f.scenarios ? f.proven / f.scenarios : -1;
      case "scenarios":
        return f.scenarios;
      case "anchors":
        return f.anchors;
      case "drift":
        return f.drift;
      case "lifecycle":
        return LIFE_RANK[f.lifecycle];
      default:
        return f.label ?? f.slug;
    }
  };
  return [...features].sort((a, b) => {
    const x = val(a);
    const y = val(b);
    const r =
      typeof x === "string" && typeof y === "string"
        ? compareNames(x, y, locale)
        : x < y
          ? -1
          : x > y
            ? 1
            : 0;
    if (r !== 0) return sort.dir === "asc" ? r : -r;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

function FeatureTable({
  features,
  page = 1,
  pageSize = 25,
  sort,
  mobile,
  onPage,
  onSort,
  onSelect,
  selected,
}: ProductPageProps) {
  const { t, number: nf, locale } = useText();
  const rows = sorted(features, sort, locale).slice((page - 1) * pageSize, page * pageSize);
  const cols: Column<FeatureView>[] = [
    {
      key: "id",
      label: "Record",
      sortable: true,
      render: (f) => (
        <span className="t-stack" style={{ gap: 2 }}>
          <span className={f.label ? undefined : "t-mono"}>{f.label ?? f.slug}</span>
          <span className="t-meta t-mono">
            {f.domain}/{f.capability}
          </span>
        </span>
      ),
    },
    {
      key: "scenarios",
      label: t("ui.screens-frame.productpage-scenarios"),
      numeric: true,
      sortable: true,
      render: (f) => nf(f.scenarios),
    },
    {
      key: "proven",
      label: t("ui.screens-frame.productpage-test-named"),
      sortable: true,
      width: 180,
      render: (f) => (
        <span className="t-row" style={{ gap: 8 }}>
          <span style={{ width: 90 }} className="t-hide-mobile">
            <Meter
              value={f.scenarios ? f.proven / f.scenarios : null}
              thin
              tone={f.proven === f.scenarios ? "ok" : "warn"}
              label={t("ui.screens-frame.productpage-title-test-named", {
                title: f.label ?? f.slug,
              })}
            />
          </span>
          <span className="t-num">{pctText(pct(f.proven, f.scenarios), t)}</span>
        </span>
      ),
    },
    {
      key: "anchors",
      label: t("ui.screens-frame.productpage-anchors"),
      numeric: true,
      sortable: true,
      hideOnMobile: true,
      render: (f) => nf(f.anchors),
    },
    {
      key: "drift",
      label: t("ui.screens-frame.productpage-drift"),
      numeric: true,
      sortable: true,
      render: (f) =>
        f.drift ? <Badge tone="warn">{f.drift}</Badge> : <span className="t-muted">—</span>,
    },
    {
      key: "lifecycle",
      label: t("ui.screens-frame.productpage-lifecycle"),
      sortable: true,
      hideOnMobile: true,
      render: (f) => (
        <Badge
          tone={f.lifecycle === "active" ? "ok" : f.lifecycle === "planned" ? "plan" : "neutral"}
        >
          {t(LIFECYCLE[f.lifecycle])}
        </Badge>
      ),
    },
  ];
  return (
    <div className="t-stack" style={{ gap: 4 }} data-testid="product-list">
      <DataTable
        label={t("ui.screens-frame.productpage-records-product")}
        columns={cols}
        rows={rows}
        rowKey={(f) => f.id}
        sort={sort}
        onSortChange={(next) => onSort?.(next.key)}
        onRowClick={(f) => onSelect?.(selected === f.id ? null : f.id)}
        dense
      />
      <Pagination
        page={page}
        pageSize={pageSize}
        total={features.length}
        compact={mobile}
        onPageChange={onPage}
      />
    </div>
  );
}

/** Selection ----------------------------------------------------------------------------------------------- */

function StoreyRanking({
  lens,
  features,
  onSelect,
  storeyContentsHref,
  onOpenStoreyContents,
}: ProductPageProps & { lens: CountLens }) {
  const text = useText();
  const { t, plural, number } = text;
  const heading = t(
    lens === "fixes"
      ? "ui.screens-frame.productpage-most-bug-fixes"
      : "ui.screens-frame.productpage-most-deviations",
  );
  const counts = features.flatMap((feature) => {
    const count = storeyCount(feature, lens);
    return count == null ? [] : [{ feature, count }];
  });
  const affected = counts
    .filter(({ count }) => count > 0)
    .sort((a, b) => b.count - a.count || a.feature.id.localeCompare(b.feature.id));
  const total =
    lens === "fixes"
      ? new Set(
          counts.flatMap(({ feature }) => feature.fixCommits?.map(({ commit }) => commit) ?? []),
        ).size
      : counts.reduce((sum, row) => sum + row.count, 0);
  const href = storeyContentsHref?.(lens);
  return (
    <aside
      className="t-raised t-a-product__aside t-stack t-a-storey-ranking"
      aria-label={heading}
      data-testid="storey-ranking"
    >
      <h2 className="t-h3">{heading}</h2>
      <p className="t-meta" data-testid="storey-total">
        {affected.length
          ? storeyTotalText(text, lens, total)
          : t(features.length && !counts.length ? NOT_MEASURED : STOREY_NONE)}
      </p>
      <ol className="t-a-storey-ranking__rows">
        {affected.slice(0, 8).map(({ feature, count }) => (
          <li key={feature.id}>
            <button
              type="button"
              className="t-a-storey-ranking__row"
              onClick={() => onSelect?.(feature.id)}
            >
              <span className={feature.label ? "t-wrap" : "t-mono t-wrap"}>
                {feature.label ?? feature.id}
              </span>
              <span className="t-num">{number(count)}</span>
              <span className="t-a-storey-ranking__bar" aria-hidden="true">
                <span
                  style={{
                    width: `${(100 * count) / affected[0].count}%`,
                    background: storeyFill(feature, lens),
                  }}
                />
              </span>
            </button>
          </li>
        ))}
      </ol>
      {href && affected.length ? (
        <a
          className="t-a-link"
          href={href}
          onClick={(event) => {
            if (
              !onOpenStoreyContents ||
              event.ctrlKey ||
              event.metaKey ||
              event.shiftKey ||
              event.altKey
            )
              return;
            event.preventDefault();
            onOpenStoreyContents(href);
          }}
        >
          {plural("ui.screens-frame.productpage-all-count-records", affected.length)}
        </a>
      ) : null}
    </aside>
  );
}

function Selection({
  f,
  bare,
  onOpenRecord,
  onOpenCapability,
  onSelect,
  driftMeasured,
}: ProductPageProps & { f: FeatureView; bare?: boolean }) {
  const text = useText();
  const { t, plural, number: nf } = text;
  const p = pct(f.proven, f.scenarios);
  return (
    <div className="t-stack t-a-sel" style={{ gap: 14 }} data-testid="selection">
      {!bare ? (
        <div className="t-row t-row--between">
          <span className="t-eyebrow">{t("ui.screens-frame.productpage-selection")}</span>
          <Button
            size="small"
            variant="quiet"
            icon="close"
            aria-label={t("ui.screens-frame.productpage-clear-selection")}
            onClick={() => onSelect?.(null)}
          />
        </div>
      ) : null}
      {!bare ? (
        <span className="t-row" style={{ gap: 8 }}>
          <span className={f.label ? "t-h3" : "t-h3 t-mono"}>{f.label ?? f.slug}</span>
          {f.ownerConfirmed ? <RecordCheck /> : null}
        </span>
      ) : f.ownerConfirmed ? (
        <RecordCheck />
      ) : null}
      <span className="t-muted t-clamp-3">{f.summary}</span>
      <div className="t-row" style={{ gap: 14 }}>
        <Ring value={p} size={64} label={t("ui.screens-frame.productpage-test-named-selection")} />
        <div className="t-stack" style={{ gap: 6 }}>
          <span>
            {t("ui.screens-frame.productpage-proven-scenarios-scenarios-test-named", {
              proven: f.proven,
              scenarios: f.scenarios,
            })}
          </span>
          <Mosaic
            cells={f.mosaic ?? Array.from({ length: f.scenarios }, (_, i) => i < f.proven)}
            checks={f.confirmed}
            label={t("ui.screens-frame.productpage-promises")}
          />
        </div>
      </div>
      <dl className="t-a-kv">
        <dt>{t("ui.screens-frame.productpage-area")}</dt>
        <dd>
          <button
            type="button"
            className="t-a-link"
            onClick={() => onOpenCapability?.(f.domain, f.capability)}
          >
            {f.domain} / {f.capability}
          </button>
        </dd>
        <dt>{t("ui.screens-frame.productpage-anchors")}</dt>
        <dd>{nf(f.anchors)}</dd>
        <dt>{t("ui.screens-frame.productpage-tests")}</dt>
        <dd>{nf(f.tests)}</dd>
        <dt>{t(STOREY_LENS_NAMES.fixes)}</dt>
        <dd data-testid="selected-fix-count">{storeyCountText(text, storeyCount(f, "fixes"))}</dd>
        <dt>{t(STOREY_LENS_NAMES.deviations)}</dt>
        <dd data-testid="selected-deviation-count">
          {storeyCountText(text, storeyCount(f, "deviations"))}
        </dd>
        <dt>{t("ui.screens-frame.productpage-drift")}</dt>
        <dd className={f.drift ? "t-warn" : undefined}>
          {f.drift
            ? plural("ui.screens-frame.productpage-count-files", f.drift)
            : driftMeasured === false
              ? t("ui.screens-frame.productpage-not-measured")
              : t("ui.screens-frame.productpage-none")}
        </dd>
        <dt>{t("ui.screens-frame.productpage-knowledge-open")}</dt>
        <dd>{t("ui.screens-frame.productpage-count-5", { count: f.knowledgeOpen })}</dd>
        <dt>{t("ui.screens-frame.productpage-created")}</dt>
        <dd>{f.createdAt ?? "—"}</dd>
      </dl>
      <Button variant="primary" iconAfter="forward" onClick={() => onOpenRecord?.(f.id)}>
        {t("ui.screens-frame.productpage-open-record")}
      </Button>
    </div>
  );
}

/** The chosen record's recordings under its card: a chosen scenario's own
 * first, otherwise the record's; the full-screen viewer one press away. */
function SelectionMedia({
  f,
  items,
  scenario,
  onOpenRecord,
  onOpenScenario,
}: {
  f: FeatureView;
  items: MediaItem[];
  scenario: string | null;
  onOpenRecord?: (id: string) => void;
  onOpenScenario?: (record: string, scenario: string) => void;
}) {
  const fits = (id: string | null) => items.some((i) => i.scenario === id);
  const [active, setActive] = useState<string | null>(
    scenario && fits(scenario) ? scenario : (items[0]?.scenario ?? null),
  );
  // A storey chosen later shows its scenario's recording, when it has one.
  const [seen, setSeen] = useState(scenario);
  if (scenario !== seen) {
    setSeen(scenario);
    if (scenario && fits(scenario)) setActive(scenario);
  }
  const [full, setFull] = useState(false);
  const current = items.find((i) => i.scenario === active) ?? items[0];
  const cover = items.find((i) => i.scenario === null)?.media;
  return (
    <>
      <RecordMediaCard
        items={items}
        active={current?.scenario ?? null}
        onActive={setActive}
        onFull={() => setFull(true)}
      />
      {full && current ? (
        <RecordMediaViewer
          media={current.media}
          cover={cover}
          recordId={f.id}
          recordLabel={f.label}
          summary={f.summary}
          scenarios={items.flatMap((i) =>
            i.scenario
              ? [
                  {
                    id: i.scenario,
                    label: i.label !== i.scenario ? i.label : undefined,
                    media: i.media,
                    steps: i.steps ?? [],
                  },
                ]
              : [],
          )}
          active={current.scenario ?? undefined}
          onSelect={setActive}
          onClose={() => setFull(false)}
          onOpenRecord={onOpenRecord ? () => onOpenRecord(f.id) : undefined}
          onOpenScenario={onOpenScenario ? (id) => onOpenScenario(f.id, id) : undefined}
        />
      ) : null}
    </>
  );
}

/** A scenario chosen on a tower's storey: the scenario as the record page
 * shows it, its record, and the way back to the record. */
function ScenarioSelection({
  f,
  s,
  bare,
  onSelect,
  onOpenRecord,
}: ProductPageProps & { f: FeatureView; s: RecordScenario; bare?: boolean }) {
  const { t } = useText();
  return (
    <div className="t-stack t-a-sel" style={{ gap: 14 }} data-testid="selection-scenario">
      {!bare ? (
        <div className="t-row t-row--between">
          <span className="t-eyebrow">{t("ui.screens-frame.productpage-scenario")}</span>
          <Button
            size="small"
            variant="quiet"
            icon="close"
            aria-label={t("ui.screens-frame.productpage-clear-selection")}
            onClick={() => onSelect?.(null)}
          />
        </div>
      ) : null}
      <ScenarioCard s={s} render={(text) => text} />
      <dl className="t-a-kv">
        <dt>{t("ui.screens-frame.productpage-record")}</dt>
        <dd className="t-stack" style={{ gap: 2 }}>
          <span className="t-row" style={{ gap: 8 }}>
            <button
              type="button"
              className={f.label ? "t-a-link" : "t-a-link t-mono"}
              data-testid="selection-scenario-record"
              onClick={() => onOpenRecord?.(f.id)}
            >
              {f.label ?? f.id}
            </button>
            {f.ownerConfirmed ? <RecordCheck /> : null}
          </span>
          <span className="t-muted t-clamp-3">{f.summary}</span>
        </dd>
      </dl>
      <Button variant="quiet" icon="back" onClick={() => onSelect?.(f.id)}>
        {t("ui.screens-frame.productpage-back-record")}
      </Button>
    </div>
  );
}

function DistrictStrip({
  domains,
  features,
  onOpenDomain,
}: {
  domains: DomainView[];
  features: FeatureView[];
  onOpenDomain?: (id: string) => void;
}) {
  const { t, plural } = useText();
  return (
    <div
      className="t-a-strip t-stagger"
      role="list"
      aria-label={t("ui.screens-frame.productpage-areas")}
      data-testid="district-strip"
    >
      {domains.map((d) => {
        const fs = features.filter((f) => f.domain === d.id);
        const s = fs.reduce((a, f) => a + f.scenarios, 0);
        const p = fs.reduce((a, f) => a + f.proven, 0);
        return (
          <div role="listitem" key={d.id}>
            <ListRow
              lead={<Ring value={pct(p, s)} size={36} label={d.title} />}
              title={d.title}
              sub={`${plural("ui.screens-frame.productpage-count-records", fs.length)} · ${plural(
                "ui.screens-frame.productpage-count-capabilities",
                d.capabilities.length,
              )}`}
              trail={<Icon name="chevronRight" size={14} />}
              onClick={() => onOpenDomain?.(d.id)}
            />
          </div>
        );
      })}
    </div>
  );
}
