// Markup of the overlay: the popover (hover and pinned) and the paint legend.
// One renderer for the closed shadow root and the pinned panel's extension
// frame, so both look the same.
// @facet: workspace/hosting/inspect-overlay
// @facet-role: related
import { label } from "../extension/labels.mjs";

/* Atlas line icons, 24 grid, stroke 1.6. */
const PATHS = {
  back: '<path d="M15 5l-7 7 7 7"/>',
  code: '<path d="M9 7l-5 5 5 5"/><path d="M15 7l5 5-5 5"/>',
  pin: '<path d="M12 21s-6-6-6-11a6 6 0 0 1 12 0c0 5-6 11-6 11z"/><path d="M12 8a2 2 0 1 1 0 4 2 2 0 0 1 0-4z"/>',
  dash: '<path d="M12 4a8 8 0 1 1 0 16 8 8 0 0 1 0-16z" stroke-dasharray="3 3"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7L11.5 6.8"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1.5-1.5"/>',
  arrow: '<path d="M5 12h14"/><path d="M13 6l6 6-6 6"/>',
  close: '<path d="M6 6l12 12"/><path d="M18 6L6 18"/>',
  target:
    '<path d="M12 4a8 8 0 1 1 0 16 8 8 0 0 1 0-16z"/><path d="M12 9a3 3 0 1 1 0 6 3 3 0 0 1 0-6z"/><path d="M12 1v4"/><path d="M12 19v4"/><path d="M1 12h4"/><path d="M19 12h4"/>',
  // Record facts in the pinned panel.
  scenarios:
    '<path d="M9 6h11"/><path d="M9 12h11"/><path d="M9 18h11"/><path d="M4.5 6h.01"/><path d="M4.5 12h.01"/><path d="M4.5 18h.01"/>',
  knowledge:
    '<path d="M12 4a8 8 0 1 1 0 16 8 8 0 0 1 0-16z"/><path d="M9.6 9.5a2.5 2.5 0 1 1 3.4 2.3c-.6.3-1 .8-1 1.5v.4"/><path d="M12 16.8h.01"/>',
  rules:
    '<path d="M6 3h12v18H6z"/><path d="M9 8h6"/><path d="M9 12h6"/><path d="M9 16h3"/>',
  policies: '<path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z"/>',
  assumptions:
    '<path d="M9 18h6"/><path d="M10 21h4"/><path d="M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z"/>',
  data: '<path d="M12 4c4.4 0 8 1.3 8 3s-3.6 3-8 3-8-1.3-8-3 3.6-3 8-3z"/><path d="M4 7v10c0 1.7 3.6 3 8 3s8-1.3 8-3V7"/><path d="M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>',
  decisions: '<path d="M5 21V4"/><path d="M5 4h11l-2 4 2 4H5"/>',
  lifecycle: '<path d="M12 8a4 4 0 1 1 0 8 4 4 0 0 1 0-8z"/>',
  owner:
    '<path d="M12 4a4 4 0 1 1 0 8 4 4 0 0 1 0-8z"/><path d="M4 20c1.5-3.5 4.5-5 8-5s6.5 1.5 8 5"/>',
  variants: '<path d="M12 4l8 4-8 4-8-4z"/><path d="M4 12l8 4 8-4"/><path d="M4 16l8 4 8-4"/>',
  flags:
    '<path d="M8 7h8a5 5 0 0 1 0 10H8A5 5 0 0 1 8 7z"/><path d="M16 9.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5z"/>',
  tickets: '<path d="M4 7h16v3a2 2 0 0 0 0 4v3H4v-3a2 2 0 0 0 0-4z"/>',
  paint:
    '<path d="M4 4h16v6H4z"/><path d="M12 10v4"/><path d="M10 14h4v6h-4z"/>',
};

export function icon(name, size = 16, weight = 1.6) {
  return `<svg class="t-icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${weight}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PATHS[name] ?? PATHS.dash}</svg>`;
}

/** The FACET mark: two blocks, ink and signal. */
export function mark(size = 20) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 100 100" class="t-logo-mark" aria-hidden="true"><rect x="0" y="11" width="44" height="78" style="fill:var(--t-ink)"/><rect x="56" y="11" width="44" height="78" style="fill:var(--t-signal)"/></svg>`;
}

export const esc = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );

const kbd = (...keys) =>
  keys.map((k) => `<kbd class="t-kbd">${esc(k)}</kbd>`).join("");

/** A commit as the overlay prints it. */
export const short = (commit) => String(commit || "").slice(0, 7);

const STEP = /^(Given|When|Then|And|But)\s+(.*)$/i;

function gherkinInline(statement) {
  return statement
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((line) => {
      const m = line.match(STEP);
      if (!m) return esc(line);
      const k = m[1].toLowerCase();
      return `<span class="k ${k === "when" ? "w" : k === "then" ? "t" : ""}">${esc(m[1])}</span> ${esc(m[2])}`;
    })
    .join(" ");
}

function steps(statement) {
  const rows = statement
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  return `<dl class="t-b-steps">${rows
    .map((line) => {
      const m = line.match(STEP) || [null, "", line];
      const k = m[1].toLowerCase();
      return `<div class="t-b-steps__row t-b-steps__row--${k}"><dt>${esc(m[1])}</dt><dd>${esc(m[2])}</dd></div>`;
    })
    .join("")}</dl>`;
}

function scenarioHTML(item, { pinned, open, language }) {
  const note = item.unknown
    ? `<span class="fx-scn__note">${icon("dash", 11)}<span>${esc(label("ui.browser-overlay.render-record-has-no-such-scenario", {}, language))}</span></span>`
    : "";
  return `<li class="fx-scn" ${open ? "data-open" : ""}>
      <button type="button" class="fx-scn__row" ${pinned ? `aria-expanded="${!!open}"` : 'tabindex="-1"'} data-scn>
        <span class="fx-scn__id">${esc(item.id)}</span>
        <span class="fx-scn__gwt">${gherkinInline(item.statement)}</span>
        <span class="fx-scn__more">${steps(item.statement)}</span>
        ${note}
      </button></li>`;
}

/** The text of a record fact, e.g. "3 scenarios" or "2/5 answered". */
const FACT_TEXT = {
  lifecycle: "",
  owner: "",
  knowledge: "ui.browser-overlay.render-count-total-answered",
  scenarios: "ui.browser-overlay.render-count-scenarios",
  rules: "ui.browser-overlay.render-count-business-rules",
  files: "ui.browser-overlay.render-count-files-code",
  surfaces: "ui.browser-overlay.render-count-marked-elements",
  related: "ui.browser-overlay.render-count-related-records",
  policies: "ui.browser-overlay.render-count-policies",
  assumptions: "ui.browser-overlay.render-count-assumptions",
  data: "ui.browser-overlay.render-count-data-entities",
  decisions: "ui.browser-overlay.render-count-decisions",
  variants: "ui.browser-overlay.render-count-variants",
  flags: "ui.browser-overlay.render-count-feature-flags",
  tickets: "ui.browser-overlay.render-count-tickets",
};

/**
 * The section of Atlas's record page a fact leads to; a fact without one
 * (lifecycle, owner, flags, tickets) is not a link. The background accepts
 * only these names.
 */
export const FACT_SECTION = {
  knowledge: "knowledge",
  scenarios: "promises",
  rules: "rules",
  policies: "rules",
  assumptions: "rules",
  data: "rules",
  files: "code",
  surfaces: "code",
  related: "relations",
  variants: "relations",
  decisions: "relations",
};
/** Facts drawn with an icon the overlay already uses elsewhere. */
const FACT_ICON = { files: "code", surfaces: "target", related: "link" };

/** What each fact means, as its tooltip. */
const FACT_TITLE = {
  lifecycle: "ui.browser-overlay.render-lifecycle",
  owner: "ui.browser-overlay.render-owner",
  knowledge: "ui.browser-overlay.render-knowledge-questions-owner-answered",
  scenarios: "ui.browser-overlay.render-scenarios-record-describes",
  rules: "ui.browser-overlay.render-business-rules-contract",
  files: "ui.browser-overlay.render-source-files-its-anchors-point",
  surfaces: "ui.browser-overlay.render-elements-source-carry-its-reference",
  related: "ui.browser-overlay.render-records-depends-depend-replace",
  policies: "ui.browser-overlay.render-policies-govern-feature",
  assumptions: "ui.browser-overlay.render-assumptions-feature-relies",
  data: "ui.browser-overlay.render-data-entities-feature-reads-writes",
  decisions: "ui.browser-overlay.render-decision-records-its-intent-names",
  variants: "ui.browser-overlay.render-variants-feature",
  flags: "ui.browser-overlay.render-feature-flags-guard",
  tickets: "ui.browser-overlay.render-tickets-about-feature-whole",
};

/**
 * The record at a glance: one row of icon, number and short label per fact
 * the record carries. The details stay in Atlas: with `linked`, a fact that
 * has a section on the record page is a button that opens it there.
 */
export function factsHTML(facts, language, { linked = false } = {}) {
  if (!Array.isArray(facts) || !facts.length) return "";
  const items = facts
    .filter((f) => f && FACT_TITLE[f.kind])
    .map((f) => {
      const title = label(FACT_TITLE[f.kind], {}, language);
      let value;
      if (f.kind === "lifecycle" || f.kind === "owner") value = `<span>${esc(f.value)}</span>`;
      else if (f.kind === "knowledge") {
        const total = Math.max(0, Math.min(Number(f.total) || 0, 12));
        const count = Math.max(0, Math.min(Number(f.count) || 0, total));
        const ratio = `<span class="fx-ratio" aria-hidden="true">${Array.from({ length: total }, (_, i) => `<i ${i < count ? "data-on" : ""}></i>`).join("")}</span>`;
        value = `${ratio}<span>${esc(label(FACT_TEXT.knowledge, { count, total }, language))}</span>`;
      } else {
        const count = Math.max(0, Number(f.count) || 0);
        value = `<span>${esc(label(FACT_TEXT[f.kind], { count }, language))}</span>`;
      }
      const inner = `<span class="fx-fact__ico">${icon(FACT_ICON[f.kind] ?? f.kind, 13)}</span>${value}<span class="fx-sr">${esc(title)}</span>`;
      const section = linked ? FACT_SECTION[f.kind] : undefined;
      return section
        ? `<li class="fx-fact" data-fact="${esc(f.kind)}"><button type="button" class="fx-fact__go" data-section="${section}" title="${esc(title)}">${inner}</button></li>`
        : `<li class="fx-fact" data-fact="${esc(f.kind)}" title="${esc(title)}">${inner}</li>`;
    });
  return `<ul class="fx-facts" aria-label="${esc(label("ui.browser-overlay.render-record-glance", {}, language))}">${items.join("")}</ul>`;
}

/**
 * The popover. `links` holds the URLs the background computed for this record
 * (Atlas, source); the page never supplies them. `facts` are the record's
 * facts the background computed for the pinned panel.
 */
export function popoverHTML(info, { pinned = false, language, links = {}, facts = [] }) {
  const feature = info.feature;
  const [domain = "", capability = "", ...name] = feature.id.split("/");
  const items = info.items;
  const shown = pinned ? items : items.slice(0, 3);
  const hidden = items.length - shown.length;
  const pinTitle = label("ui.browser-overlay.render-click-pin-alt-shift-f", {}, language);
  const pinAria = label("ui.browser-overlay.render-pin-panel", {}, language);
  const anchor = feature.anchor
    ? `<div class="row">${icon("code", 12)}<code>${esc(feature.anchor.path)}:${feature.anchor.line}</code></div>`
    : "";
  const pinButton = pinned
    ? ""
    : `<button type="button" class="t-btn t-btn--quiet t-btn--small t-btn--icon fx-pinbtn" data-pin aria-label="${esc(pinAria)}" title="${esc(pinTitle)}">${icon("pin", 14)}</button>`;
  const body = `<div class="fx-feat">
        <div class="fx-pop__head"><div class="fx-pop__where">${esc(domain)} / ${esc(capability)}</div><div class="fx-pop__name">${esc(name.join("/"))}</div>${pinButton}</div>
        <p class="fx-pop__sum">${esc(feature.summary)}</p>
        ${pinned ? factsHTML(facts, language, { linked: true }) : ""}
        <div class="fx-secttl">${esc(label("ui.browser-overlay.render-scenarios-element", {}, language))} <span>${items.length}</span></div>
        <ul class="fx-scns">${shown.map((item) => scenarioHTML(item, { pinned, open: pinned, language })).join("")}</ul>
        ${hidden > 0 ? `<p class="fx-hidden-n">${esc(label("ui.browser-overlay.render-count-more-pin-see-all", { count: hidden }, language))}</p>` : ""}
        ${pinned && info.others.length ? `<div class="fx-secttl">${esc(label("ui.browser-overlay.render-other-scenarios-feature", {}, language))} <span>${info.others.length}</span></div><ul class="fx-scns fx-other">${info.others.map((item) => scenarioHTML(item, { pinned: true, open: false, language })).join("")}</ul>` : ""}
        <div class="fx-prov">
          <div class="row">${icon("target", 12)}${label("ui.browser-overlay.render-matched-attribute", { attribute: "<code>data-facet-ref</code>" }, language)}</div><div class="row fx-attr"><code>${esc(info.value)}</code></div>
          ${anchor}
        </div>
      </div>`;
  const pinbar = pinned
    ? `<div class="fx-pop__pinbar">${icon("pin", 14)}<span>${esc(label("ui.browser-overlay.render-pinned", {}, language))}</span>${kbd("Esc")}<span>${esc(label("ui.browser-overlay.render-release", {}, language))}</span><button type="button" class="t-btn t-btn--quiet t-btn--small t-btn--icon" data-unpin aria-label="${esc(label("ui.browser-overlay.render-release-panel", {}, language))}">${icon("close", 14)}</button></div>`
    : "";
  const sourceLabel = esc(label("ui.browser-overlay.render-open-source", {}, language));
  const copyLabel = esc(label("ui.browser-overlay.render-copy-link", {}, language));
  const source = links.source
    ? `<a class="t-btn t-btn--small" data-src href="${esc(links.source)}" target="_blank" rel="noopener noreferrer" title="${sourceLabel}">${icon("code", 14)}<span>${sourceLabel}</span></a>`
    : "";
  const actions = `<div class="fx-actions">
      <button type="button" class="t-btn t-btn--small t-btn--primary" data-reader>${icon("arrow", 14)}<span>${esc(label("ui.browser-overlay.render-open-atlas", {}, language))}</span></button>
      <button type="button" class="t-btn t-btn--small" data-copy title="${copyLabel}">${icon("link", 14)}<span>${copyLabel}</span></button>
      ${source}
      ${pinned ? "" : `<span class="fx-keyhint">${esc(label("ui.browser-overlay.render-pin", {}, language))} ${kbd("Alt", "Shift", "F")}</span>`}
    </div>`;
  return `${pinbar}<div class="fx-pop__scroll">${body}</div>${actions}`;
}

/**
 * Keeps the action buttons on one row: where the labels do not fit (a long
 * language, a fallback font), "Open source" and then "Copy link" show their
 * icon only and keep their label as name and tooltip.
 */
export function fitActions(pop) {
  const row = pop?.querySelector(".fx-actions");
  if (!row) return;
  delete row.dataset.compact;
  const buttons = [...row.querySelectorAll(".t-btn")];
  const wraps = () => new Set(buttons.map((b) => b.offsetTop)).size > 1;
  for (const level of ["1", "2"]) {
    if (!wraps()) return;
    row.dataset.compact = level;
  }
}

/** The paint legend: elements that carry a reference and interactive ones that do not. */
export function legendHTML(counts, { filter, language }) {
  const t = (key, values) => label(key, values, language);
  const row = (kind, title, sub, count) =>
    `<li><button type="button" class="fx-lrow ${filter && filter !== kind ? "dim" : ""}" aria-pressed="${filter === kind}" data-filter="${kind}"><span class="fx-sw" data-tone="${kind}"></span><span>${esc(title)}<small>${esc(sub)}</small></span><span class="n">${count}</span></button></li>`;
  return `<div class="fx-legend__head">${mark(16)}<span>${esc(t("ui.browser-overlay.render-paint"))}</span>${kbd("Alt", "Shift", "P")}<button type="button" class="t-btn t-btn--quiet t-btn--small t-btn--icon" data-paint-off aria-label="${esc(t("ui.browser-overlay.render-turn-paint-mode-off"))}">${icon("close", 14)}</button></div>
      <ul>${row("mark", t("ui.browser-overlay.render-marked"), t("ui.browser-overlay.render-carries-data-facet-ref"), counts.mark)}${row("none", t("ui.browser-overlay.render-unmapped"), t("ui.browser-overlay.render-interactive-no-data-facet-ref"), counts.none)}</ul>
      <div class="fx-legend__foot">${filter ? `<button type="button" class="t-btn t-btn--quiet t-btn--small" data-filter="">${esc(t("ui.browser-overlay.render-show-all"))}</button>` : esc(t("ui.browser-overlay.render-click-row-show-only-those"))}</div>`;
}
