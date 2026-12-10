/** Geometry of the product city and the treemap. Pure functions, no React:
 * domains become districts and capabilities blocks, each block as large as
 * its records need. The 3D city stands one building on each block. */

import type { DomainView, FeatureView } from "./model";

export const ISO_C = Math.cos(Math.PI / 6);
export const ISO_S = 0.5;

/** World (x, y, z) to screen (sx, sy) in units; z is height. */
export function iso(x: number, y: number, z = 0): [number, number] {
  return [(x - y) * ISO_C, (x + y) * ISO_S - z];
}

export type Plate = { key: string; label: string; x: number; y: number; w: number; d: number };
export type CityLayout = {
  districts: (Plate & { domain: string })[];
  blocks: (Plate & { domain: string; capability: string })[];
};

const FOOT = 1;
const GAP = 0.45;
/** From one record's footprint to the next on its block, in layout units. */
export const RECORD_STEP = FOOT + GAP;
const BLOCK_PAD = 0.6;
const STREET = 1.4;
const DISTRICT_PAD = 1.1;
const DISTRICT_GAP = 3;

export function layoutCity(domains: DomainView[], features: FeatureView[]): CityLayout {
  const blocks: CityLayout["blocks"] = [];
  const districts: CityLayout["districts"] = [];

  // Measure every district first, then place them in rows.
  const measured = domains.map((d) => {
    const caps = d.capabilities.map((c) => {
      const fs = features.filter((f) => f.domain === d.id && f.capability === c.id);
      const cols = Math.max(1, Math.ceil(Math.sqrt(fs.length)));
      const rows = Math.max(1, Math.ceil(fs.length / cols));
      const w = cols * FOOT + (cols - 1) * GAP + BLOCK_PAD * 2;
      const dpt = rows * FOOT + (rows - 1) * GAP + BLOCK_PAD * 2;
      return { c, fs, cols, w, d: dpt };
    });
    const perRow = Math.max(1, Math.ceil(Math.sqrt(caps.length)));
    const rowsOf: (typeof caps)[] = [];
    for (let i = 0; i < caps.length; i += perRow) rowsOf.push(caps.slice(i, i + perRow));
    const width =
      Math.max(4, ...rowsOf.map((r) => r.reduce((a, c) => a + c.w, 0) + (r.length - 1) * STREET)) +
      DISTRICT_PAD * 2;
    const depth =
      Math.max(
        4,
        rowsOf.reduce((a, r) => a + Math.max(...r.map((c) => c.d)), 0) +
          (rowsOf.length - 1) * STREET,
      ) +
      DISTRICT_PAD * 2;
    return { d, rowsOf, width, depth };
  });

  const area = measured.reduce((a, m) => a + m.width * m.depth, 0);
  const maxRow = Math.max(Math.sqrt(area) * 1.25, ...measured.map((m) => m.width));
  let cx = 0;
  let cy = 0;
  let rowDepth = 0;
  for (const m of measured) {
    if (cx > 0 && cx + m.width > maxRow) {
      cx = 0;
      cy += rowDepth + DISTRICT_GAP;
      rowDepth = 0;
    }
    districts.push({
      key: m.d.id,
      domain: m.d.id,
      label: m.d.title,
      x: cx,
      y: cy,
      w: m.width,
      d: m.depth,
    });
    let by = cy + DISTRICT_PAD;
    for (const row of m.rowsOf) {
      let bx = cx + DISTRICT_PAD;
      for (const cap of row) {
        blocks.push({
          key: `${m.d.id}/${cap.c.id}`,
          domain: m.d.id,
          capability: cap.c.id,
          label: cap.c.title,
          x: bx,
          y: by,
          w: cap.w,
          d: cap.d,
        });
        bx += cap.w + STREET;
      }
      by += Math.max(...row.map((c) => c.d)) + STREET;
    }
    cx += m.width + DISTRICT_GAP;
    rowDepth = Math.max(rowDepth, m.depth);
  }

  return { districts, blocks };
}

/** SVG points string of a world-space quad. */
export function quad(pts: [number, number, number][], unit: number) {
  return pts
    .map(([x, y, z]) => {
      const [sx, sy] = iso(x, y, z);
      return `${(sx * unit).toFixed(1)},${(sy * unit).toFixed(1)}`;
    })
    .join(" ");
}

/** Treemap ------------------------------------------------------------------------------------------ */

export type Rect = { x: number; y: number; w: number; h: number };

/** Squarified treemap: lays out `values` (any order) inside `r`, returns rects in input order. */
export function squarify(values: number[], r: Rect): Rect[] {
  const total = values.reduce((a, v) => a + v, 0);
  const out: Rect[] = new Array(values.length);
  if (!total || !values.length) return values.map(() => ({ x: r.x, y: r.y, w: 0, h: 0 }));
  const scale = (r.w * r.h) / total;
  const items = values.map((v, i) => ({ i, a: v * scale })).sort((a, b) => b.a - a.a);
  let rect = { ...r };
  let row: typeof items = [];
  const worst = (rw: typeof items, side: number) => {
    const s = rw.reduce((a, x) => a + x.a, 0);
    const mx = Math.max(...rw.map((x) => x.a));
    const mn = Math.min(...rw.map((x) => x.a));
    return Math.max((side * side * mx) / (s * s), (s * s) / (side * side * mn));
  };
  const flush = () => {
    const s = row.reduce((a, x) => a + x.a, 0);
    const horizontal = rect.w >= rect.h;
    const side = horizontal ? rect.h : rect.w;
    const thick = side ? s / side : 0;
    let off = 0;
    for (const it of row) {
      const len = thick ? it.a / thick : 0;
      out[it.i] = horizontal
        ? { x: rect.x, y: rect.y + off, w: thick, h: len }
        : { x: rect.x + off, y: rect.y, w: len, h: thick };
      off += len;
    }
    rect = horizontal
      ? { x: rect.x + thick, y: rect.y, w: rect.w - thick, h: rect.h }
      : { x: rect.x, y: rect.y + thick, w: rect.w, h: rect.h - thick };
    row = [];
  };
  for (const it of items) {
    const side = Math.min(rect.w, rect.h);
    if (!row.length || worst([...row, it], side) <= worst(row, side)) {
      row.push(it);
    } else {
      flush();
      row.push(it);
    }
  }
  if (row.length) flush();
  return out;
}

/** Breaks a label into lines of at most `n` characters, at spaces only: a word
 * is never split, so a word longer than a line stands on a line of its own and
 * runs past it. Nothing is dropped and nothing is cut. */

export function wrapLabel(label: string, n: number): string[] {
  const width = Math.max(1, Math.floor(n));
  const lines: string[] = [];
  let line = "";
  for (const word of label.split(/\s+/).filter(Boolean)) {
    if (!line) line = word;
    else if (line.length + 1 + word.length <= width) line = `${line} ${word}`;
    else {
      lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  return lines;
}
