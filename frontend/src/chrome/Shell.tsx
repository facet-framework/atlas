import type { HostLoadStatus } from "../model/live";
import { WorkspaceSwitcher, useWorkspaceControls } from "@/reader/global-workspaces";
const ATLAS_NAME = "FACET Atlas";
const PALETTE_KEY = "K";
/** Ctrl K, and Cmd K on a Mac, in the form of `aria-keyshortcuts`. */
const PALETTE_SHORTCUT = "Control+K Meta+K";
import { useLayoutEffect, useRef, type ReactNode, type RefObject } from "react";
import { useText, type FacetText } from "../component-text/TextProvider";
import {
  AppBar,
  Button,
  HistoryNav,
  HistoryMenu as UiHistoryMenu,
  MenuButton,
  MobileTabBar as UiMobileTabBar,
  MoreSheet as UiMoreSheet,
  NavBar as UiNavBar,
  type AppBarModeSwitch,
  type ColorMode,
  type IconName,
  type TabBarItem,
  type NavItem as UiNavItem,
} from "@facet-tools/ui";
import { ratioPercent } from "../share";

/* Logo -------------------------------------------------------------------- */

/**
 * The mark's geometry geometry: two equal blocks
 * 44 × 78 in a 100 × 100 field, a gap of 12, the right block offset 22 below
 * the left. Never rounded: rounded corners are on the sheet's "not allowed" list.
 */
export const MARK = { block: 44, height: 78, gap: 12, offset: 22 } as const;

/**
 * The offset the mark shows for a drift share (0–1): level blocks for no
 * drift, the full brand offset when everything drifted, and at least 6 units
 * for any drift at all, so one drifting record still reads as offset. `null`
 * means not measured, which is never drawn as level (that would say zero).
 */
export function driftOffset(share: number | null | undefined): number | null {
  if (share == null || !Number.isFinite(share)) return null;
  if (share <= 0) return 0;
  return Math.max(6, Math.min(MARK.offset, 2 * Math.round((MARK.offset / 2) * share)));
}

export type LogoProps = {
  size?: number;
  /**
   * The drift share (0–1) the offset follows. Left out, the mark is the brand
   * mark; `null` is not measured and draws the resting colourway at the brand
   * offset, so an unmeasured state never reads as "no drift".
   */
  drift?: number | null;
  /** An accessible name; without one the mark is decoration beside a label. */
  label?: string;
  /**
   * The colour of the offset block: the brand signal, or the warning and bad
   * tones for a measured drift that is light or strong.
   */
  tone?: DriftTone;
};

/** How strongly a measured drift reads in the mark's second block. */
export type DriftTone = "signal" | "warn" | "bad";

/** Two offset blocks: the reader's mark. With `drift`, the offset is the measured drift. */
export function Logo({ size = 20, drift, label, tone = "signal" }: LogoProps) {
  const measured = drift === undefined ? MARK.offset : driftOffset(drift);
  const offset = measured ?? MARK.offset;
  const state =
    drift === undefined ? "brand" : measured == null ? "unmeasured" : offset ? "drift" : "level";
  // The pair stays centred in the field whatever the offset.
  const top = (MARK.offset - offset) / 2;
  const resting = state === "unmeasured";
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 100 100"
      className="t-logo-mark"
      data-testid="logo-mark"
      data-state={state}
      data-offset={offset}
      data-tone={resting ? "resting" : tone}
      {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}
    >
      <rect
        x="0"
        y="0"
        width={MARK.block}
        height={MARK.height}
        style={{
          fill: resting ? "var(--t-fg-faint)" : "var(--t-fg-default)",
          transform: `translateY(${top}px)`,
        }}
      />
      <rect
        x={MARK.block + MARK.gap}
        y="0"
        width={MARK.block}
        height={MARK.height}
        style={{
          fill: resting ? "var(--t-fg-faint)" : `var(--t-intent-${tone})`,
          transform: `translateY(${top + offset}px)`,
        }}
      />
    </svg>
  );
}

/** The accessible name of a drift mark, in the language of `t`. */
export function driftMarkLabel(share: number | null, t: FacetText["t"]) {
  if (share == null) return t("shell.mark.unmeasured");
  if (share <= 0) return t("shell.mark.level");
  return t("shell.mark.drift", { value: t("shell.percent", { value: ratioPercent(share) }) });
}

/** The mark as a drift indicator: offset by the measured share, named for a screen reader. */
export function DriftMark({ share, size = 40 }: { share: number | null; size?: number }) {
  const { t } = useText();
  return <Logo size={size} drift={share} label={driftMarkLabel(share, t)} />;
}

/* History ------------------------------------------------------------------ */

/** What kind of place a history entry is; the visible name comes from the dictionary. */
export type HistoryKind =
  "overviewPage" | "area" | "record" | "plugin" | "overview" | "content" | "settings";

export type HistoryEntry = {
  key: string;
  time: string;
  label: string;
  kind: HistoryKind;
  sub?: string;
  current?: boolean;
};

const KIND_ICON: Record<HistoryKind, IconName> = {
  overviewPage: "home",
  area: "buildings",
  record: "document",
  plugin: "diamond",
  overview: "layers",
  content: "contents",
  settings: "settings",
};

export type HistoryMenuProps = {
  entries: HistoryEntry[];
  filter?: string;
  onFilter?: (q: string) => void;
  onPick?: (key: string) => void;
  onClear?: () => void;
};

/** The list behind `‹`: places of this session, newest first, the current one marked. */
export function HistoryMenu({ entries, filter = "", onFilter, onPick, onClear }: HistoryMenuProps) {
  const { t } = useText();
  return (
    <UiHistoryMenu
      entries={entries.map((entry) => ({
        ...entry,
        icon: KIND_ICON[entry.kind],
        sub: `${t(`shell.history.kind.${entry.kind}`)}${entry.sub ? " · " + entry.sub : ""}`,
      }))}
      scope={t("shell.history.scope")}
      filter={filter}
      onFilterChange={onFilter}
      onPick={onPick}
      onClear={onClear}
    />
  );
}

/* Top bar ------------------------------------------------------------------ */

/** `null` means not measured; it shows as a dash, never as zero. */
export type TopBarStats = {
  features: number | null;
  provenPct: number | null;
  drift: number | null;
  /**
   * Share of records with drift (0–1); the logo's offset follows it. Left out,
   * the logo stays the brand mark; with `drift: null` it is not measured.
   */
  driftShare?: number | null;
};

export type TopBarProps = {
  canBack: boolean;
  canForward: boolean;
  historyOpen?: boolean;
  history?: HistoryMenuProps;
  stats?: TopBarStats;
  roleName: string;
  /** The reader roles the bar's role menu offers, with the current one checked. */
  roles?: RoleOption[];
  currentRole?: string;
  /** The mode on screen; the bar's switch between dark and light shows and changes it. */
  mode: ColorMode;
  onBack?: () => void;
  onForward?: () => void;
  onHistory?: () => void;
  onCommand?: () => void;
  onRole?: (key: string) => void;
  onMode?: (mode: ColorMode) => void;
  onSettings?: () => void;
  /** A settings page the reader has not opened yet: the gear carries a dot. */
  settingsFresh?: boolean;
  onHome?: () => void;
  /** Mobile form: chevron, logo, search icon, menu. */
  compact?: boolean;
  onMenu?: () => void;
  /**
   * Actions the app adds to the bar, e.g. the doors plugins contribute. Drawn
   * before the command field; the compact bar leaves them to the More sheet.
   */
  actions?: ReactNode;
};

export function TopBar({
  canBack,
  canForward,
  historyOpen,
  history,
  stats,
  roleName,
  roles,
  currentRole,
  mode,
  onBack,
  onForward,
  onHistory,
  onCommand,
  onRole,
  onMode,
  onSettings,
  settingsFresh,
  onHome,
  compact,
  onMenu,
  actions,
}: TopBarProps) {
  const { t } = useText();
  const share = !stats ? undefined : stats.drift == null ? null : stats.driftShare;
  const workspaces = useWorkspaceControls();
  return (
    <AppBar
      compact={compact}
      onMenu={onMenu}
      lead={
        // The wrapper has no box of its own; it names the record the buttons
        // inside implement, for the FACET Inspect overlay.
        <span
          data-facet-ref="workspace/navigation/history#skip-filter-changes"
          style={{ display: "contents" }}
        >
          <HistoryNav
            canBack={canBack}
            canForward={canForward}
            onBack={onBack}
            onForward={onForward}
            compact={compact}
            history={
              onHistory || history
                ? {
                    open: !!historyOpen,
                    onToggle: () => onHistory?.(),
                    menu: history ? <HistoryMenu {...history} /> : null,
                  }
                : undefined
            }
          />
        </span>
      }
      brand={
        <span
          className="t-atlas-brand"
          data-testid="top-brand"
          title={share === undefined ? undefined : driftMarkLabel(share, t)}
        >
          <Logo drift={share} />
          {ATLAS_NAME}
        </span>
      }
      onHome={onHome}
      homeLabel={t("shell.top.home")}
      title={workspaces ? <WorkspaceSwitcher /> : undefined}
      stats={
        stats
          ? [
              { key: "features", label: t("shell.top.features"), value: stats.features },
              {
                key: "proven",
                label: t("shell.top.proven"),
                value: stats.provenPct,
                display:
                  stats.provenPct == null
                    ? undefined
                    : t("shell.percent", { value: stats.provenPct }),
              },
              {
                key: "drift",
                label: t("shell.top.drift"),
                value: stats.drift,
                tone: stats.drift == null ? undefined : stats.drift ? "warn" : "ok",
              },
            ]
          : undefined
      }
      command={
        onCommand
          ? {
              label: t("shell.top.command"),
              onOpen: onCommand,
              keys: [t("shell.top.ctrl"), PALETTE_KEY],
              shortcut: PALETTE_SHORTCUT,
            }
          : undefined
      }
      modeSwitch={onMode ? modeSwitch(mode, onMode) : undefined}
      settings={onSettings ? { onOpen: onSettings, fresh: settingsFresh } : undefined}
      actions={
        <>
          {actions ? (
            <div className="t-atlas-plugin-actions" data-testid="top-actions">
              {actions}
            </div>
          ) : null}
          {roles?.length ? (
            <MenuButton
              size="small"
              variant="quiet"
              icon="person"
              align="end"
              menuLabel={t("shell.role.label")}
              data-facet-ref="registry/perspectives/reader-role#reader-role"
              groups={[
                {
                  label: t("shell.role.who"),
                  select: "single",
                  items: roles.map((r) => ({
                    key: r.key,
                    label: r.name,
                    sub: r.purpose,
                    checked: r.key === currentRole,
                    onSelect: () => onRole?.(r.key),
                  })),
                },
              ]}
            >
              {roleName}
            </MenuButton>
          ) : null}
        </>
      }
    />
  );
}

/** The bar's mode switch. It names the record it implements for the FACET
 * Inspect overlay: the bar spreads these props onto the switch, though its
 * type lists only the mode props. */
function modeSwitch(mode: ColorMode, onMode: (mode: ColorMode) => void): AppBarModeSwitch {
  const props = {
    mode,
    onModeChange: onMode,
    "data-facet-ref": "customization/themes/theme-switch#toggle-to-dark",
  };
  return props;
}

/* Role menu ------------------------------------------------------------------ */

export type RoleOption = { key: string; name: string; purpose: string };

/* Navigation --------------------------------------------------------------------- */

export type NavItem = {
  key: string;
  label: string;
  icon: IconName;
  current?: boolean;
  /** A plugin area — marked with a diamond, kept after a divider. */
  plugin?: boolean;
  badge?: number;
};

function navItems(items: NavItem[], pluginNote: string): UiNavItem[] {
  return items.map(({ plugin, ...item }) =>
    plugin
      ? {
          ...item,
          secondary: true,
          mark: <span className="t-plugin-mark" aria-hidden="true" />,
          note: pluginNote,
        }
      : item,
  );
}

export function NavBar({ items, onPick }: { items: NavItem[]; onPick?: (key: string) => void }) {
  const { t } = useText();
  return (
    <UiNavBar
      label={t("shell.nav.label")}
      items={navItems(items, t("shell.nav.plugin"))}
      onPick={onPick}
    />
  );
}

export function MobileTabBar({
  items,
  onPick,
}: {
  items: TabBarItem[];
  onPick?: (key: string) => void;
}) {
  const { t } = useText();
  const bar = useRef<HTMLElement>(null);
  useTabBarHeight(bar);
  return <UiMobileTabBar ref={bar} label={t("shell.nav.label")} items={items} onPick={onPick} />;
}

/** The tab bar's drawn height as `--atlas-tabbar-height` on the root, so what
 * sits above the bar on a phone (toasts, footers, the full-height plugin
 * views) keeps clear of it. facet-ui measures only the head of the shell. */
function useTabBarHeight(bar: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const el = bar.current;
    const root = document.documentElement;
    if (!el) return;
    const write = () =>
      root.style.setProperty("--atlas-tabbar-height", `${el.getBoundingClientRect().height}px`);
    write();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(write);
    observer?.observe(el);
    return () => {
      observer?.disconnect();
      root.style.removeProperty("--atlas-tabbar-height");
    };
  }, [bar]);
}

/**
 * Everything the mobile tab bar has no room for: the remaining areas, the
 * reader role, the palette and the settings.
 */
export function MoreSheet({
  open,
  items,
  roleName,
  roles,
  currentRole,
  mode,
  onPick,
  onRole,
  onMode,
  onSettings,
  settingsFresh,
  onClose,
  actions,
}: {
  open: boolean;
  items: NavItem[];
  /** The actions the desktop top bar carries beside its command field. */
  actions?: ReactNode;
  roleName: string;
  roles?: RoleOption[];
  currentRole?: string;
  mode?: ColorMode;
  onPick?: (key: string) => void;
  onRole?: (key: string) => void;
  onMode?: (mode: ColorMode) => void;
  onSettings?: () => void;
  /** A settings page the reader has not opened yet: the settings button carries a dot. */
  settingsFresh?: boolean;
  onClose?: () => void;
}) {
  const { t } = useText();
  return (
    <UiMoreSheet
      open={open}
      title={t("shell.more.title")}
      meta={t("shell.more.role", { name: roleName })}
      items={navItems(items, t("shell.nav.plugin"))}
      onPick={onPick}
      onOpenChange={(next) => {
        if (!next) onClose?.();
      }}
      choice={
        roles
          ? {
              label: t("shell.role.label"),
              options: roles.map(({ key, name }) => ({ key, label: name })),
              current: currentRole,
              onPick: onRole,
            }
          : undefined
      }
      actions={
        actions ? (
          <div className="t-atlas-plugin-actions" data-testid="more-actions">
            {actions}
          </div>
        ) : undefined
      }
      modeSwitch={mode && onMode ? modeSwitch(mode, onMode) : undefined}
      settings={onSettings ? { onOpen: onSettings, fresh: settingsFresh } : undefined}
    />
  );
}

/* App shell ---------------------------------------------------------------------- */

/* Boot ----------------------------------------------------------------------------- */

/** The boot phases in order; each one's visible name is `shell.boot.phase.<id>`. */
export const BOOT_PHASES = [
  "connect",
  "config",
  "records",
  "enumerate",
  "index",
  "model",
  "ready",
] as const;

export type BootPhase = (typeof BOOT_PHASES)[number];

/** The five-bar wave of the loading indicator: ink, signal, three resting. */
export function LoadMark({ size = 158 }: { size?: number }) {
  const { t } = useText();
  const bars: [number, string, string][] = [
    [0, "var(--t-fg-default)", "-2s"],
    [34, "var(--t-intent-signal)", "-1.8s"],
    [68, "var(--t-fg-faint)", "-1.6s"],
    [102, "var(--t-fg-faint)", "-1.4s"],
    [136, "var(--t-fg-faint)", "-1.2s"],
  ];
  return (
    <svg
      className="t-loadmark"
      width={size}
      viewBox="0 0 158 100"
      role="img"
      aria-label={t("shell.boot.mark")}
    >
      {bars.map(([x, fill, delay]) => (
        <rect key={x} x={x} y="11" width="22" height="78" style={{ fill, animationDelay: delay }} />
      ))}
    </svg>
  );
}

export type BootScreenProps = {
  embedded?: boolean;
  cacheSettingsUrl?: string;
  transport?: HostLoadStatus;
  phase: BootPhase;
  file?: string;
  /** 0–100, or null while counting has no denominator yet. */
  progress: number | null;
  counts: { records: number | null; files: number | null; anchors: number | null };
  /** "ready" plays the flight of the mark into the logo. */
  leaving?: boolean;
  error?: { title: string; reason: string; onRetry?: () => void; actions?: ReactNode };
};

export function BootScreen({
  embedded,
  phase,
  file,
  progress,
  counts,
  leaving,
  error,
  transport,
  cacheSettingsUrl,
}: BootScreenProps) {
  const { t, number } = useText();
  const rank = BOOT_PHASES.indexOf(phase);
  const label = transport
    ? t(`shell.boot.transport.${transport.phase}`)
    : rank >= 0
      ? t(`shell.boot.phase.${phase}`)
      : phase;
  const show = (n: number | null) => (n == null ? "—" : number(n));
  return (
    <div
      className="t-boot"
      data-embedded={embedded || undefined}
      data-leaving={leaving || undefined}
      aria-live="polite"
      data-testid="boot"
    >
      <div className="t-boot__in">
        <LoadMark />
        {error ? (
          <div className="t-stack" role="alert" style={{ gap: 8 }}>
            <p className="t-boot__phase t-bad">{error.title}</p>
            <p className="t-muted" style={{ margin: 0 }}>
              {error.reason}
            </p>
            {error.actions}
            {error.onRetry ? (
              <div>
                <Button icon="refresh" onClick={error.onRetry}>
                  {t("shell.boot.reconnect")}
                </Button>
              </div>
            ) : null}
          </div>
        ) : (
          <>
            <div className="t-stack" style={{ gap: 4 }}>
              <p className="t-boot__phase">{label}</p>
              <p className="t-boot__file">
                {transport?.phase === "download" && transport.total > 0
                  ? t("shell.boot.downloadCount", {
                      done: number(transport.done),
                      total: number(transport.total),
                    })
                  : file || " "}
              </p>
            </div>
            {!transport ? (
              <ol className="t-boot__steps" aria-label={t("shell.boot.phases")}>
                {BOOT_PHASES.map((k, i) => (
                  <li
                    key={k}
                    data-state={i < rank ? "done" : i === rank ? "now" : "next"}
                    title={t(`shell.boot.phase.${k}`)}
                  />
                ))}
              </ol>
            ) : null}
            <div
              className="t-meter t-meter--signal t-meter--thin"
              role="progressbar"
              aria-label={t("shell.boot.progress")}
              aria-valuenow={progress ?? undefined}
              aria-valuetext={
                progress == null
                  ? t("shell.boot.shareUnknown")
                  : t("shell.percent", { value: progress })
              }
              data-indeterminate={progress == null || undefined}
            >
              <span
                className="t-meter__value"
                style={{ ["--atlas-value" as string]: (progress ?? 30) / 100 }}
              />
            </div>
            <div className="t-boot__counts">
              <span>
                {t("shell.boot.records")}{" "}
                <b data-testid="boot-count-records">{show(counts.records)}</b>
              </span>
              <span>
                {t("shell.boot.files")} <b data-testid="boot-count-files">{show(counts.files)}</b>
              </span>
              <span>
                {t("shell.boot.anchors")}{" "}
                <b data-testid="boot-count-anchors">{show(counts.anchors)}</b>
              </span>
              {progress == null ? (
                <span className="t-muted" data-testid="boot-no-share">
                  {t("shell.boot.noShare")}
                </span>
              ) : null}
            </div>
            {transport?.phase === "download" && cacheSettingsUrl ? (
              <aside className="t-boot__cache">
                <p>{t("shell.boot.cacheHint")}</p>
                <a href={cacheSettingsUrl} target="_blank" rel="noopener noreferrer">
                  {t("shell.boot.cacheSettings")}
                </a>
              </aside>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}
