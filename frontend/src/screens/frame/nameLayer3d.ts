/** The WebGL side of the city's names: every name is a rectangle of the
 * screen where the plan would write it, cut from one atlas of names drawn
 * once by the browser's own text renderer, large enough to stay crisp at the
 * largest size a name is shown. Each rectangle carries the depth of the
 * ground beneath it, and is drawn after the city into the same frame and
 * tested against its depth: a building in front covers a name, or the part
 * of it behind the building, as in the plan. */

import { HALO, PLAN_TYPE, estimate, type Block, type Measure, type NameKind } from "./names3d";
import type { Rgb } from "./scene3d";

const VERTEX = `
attribute vec3 aPos;
attribute vec2 aUv;
attribute vec3 aColour;
varying vec2 vUv;
varying vec3 vColour;
void main() {
  vUv = aUv;
  vColour = aColour;
  gl_Position = vec4(aPos, 1.0);
}
`;

const FRAGMENT = `
precision mediump float;
varying vec2 vUv;
varying vec3 vColour;
uniform sampler2D uAtlas;
void main() {
  float a = texture2D(uAtlas, vUv).a;
  // Premultiplied, as the canvas is.
  gl_FragColor = vec4(vColour * a, a);
}
`;

/** A name to draw: its block's corners in clip space (see `cornersOf`), its
 * lines, and the colours of its letters and of its halo, if it has one. */
export type NameQuad = {
  kind: NameKind;
  lines: string[];
  block: Block;
  corners: [number, number, number][];
  colour: Rgb;
  halo: Rgb | null;
};

export type NameLayer = {
  /** The width of a line in drawing units of the plan, as the atlas draws
   * it; a new function after each `reset`. */
  readonly measure: Measure;
  /** Draws the names over the frame the city has just drawn. */
  draw(names: NameQuad[], width: number, height: number): void;
  /** Forgets the names drawn so far, after the page's fonts arrived. */
  reset(): void;
  dispose(): void;
};

/** Atlas pixels per drawing unit of the plan: a name is never shown larger
 * than `MOST_SCALE` (2.5) times its plan size, on screens of up to two device
 * pixels per CSS pixel, so it is drawn from the atlas at its own size or
 * smaller. */
const RESOLUTION = 6;
const ATLAS_WIDTH = 2048;

/** The plan's fonts of the names (`.t-a-city__label`, `.t-a-city__cap`). */
function fontOf(kind: NameKind, px: number, families: { sans: string; mono: string }) {
  return kind === "area" ? `500 ${px}px ${families.sans}` : `400 ${px}px ${families.mono}`;
}

type Cell = { u0: number; v0: number; u1: number; v1: number };

/** A renderer of names on the context of `canvas`, which the city's renderer
 * has already made; null where there is none. */

// @facet: registry/coverage/product-city
// @facet-role: related
export function createNameLayer(canvas: HTMLCanvasElement): NameLayer | null {
  let gl: WebGLRenderingContext | null = null;
  try {
    gl = canvas.getContext("webgl") as WebGLRenderingContext | null;
  } catch {
    gl = null;
  }
  if (!gl || gl.isContextLost?.()) return null;
  const g = gl;
  const shader = (type: number, source: string) => {
    const s = g.createShader(type);
    if (!s) return null;
    g.shaderSource(s, source);
    g.compileShader(s);
    return s;
  };
  const vs = shader(g.VERTEX_SHADER, VERTEX);
  const fs = shader(g.FRAGMENT_SHADER, FRAGMENT);
  const program = g.createProgram();
  if (!vs || !fs || !program) return null;
  g.attachShader(program, vs);
  g.attachShader(program, fs);
  g.linkProgram(program);
  if (!g.getProgramParameter(program, g.LINK_STATUS)) {
    g.deleteProgram(program);
    g.deleteShader(vs);
    g.deleteShader(fs);
    return null;
  }
  const attribute = {
    pos: g.getAttribLocation(program, "aPos"),
    uv: g.getAttribLocation(program, "aUv"),
    colour: g.getAttribLocation(program, "aColour"),
  };
  const atlasAt = g.getUniformLocation(program, "uAtlas");
  const buffer = g.createBuffer();
  const texture = g.createTexture();

  // The atlas: names drawn white on clear, in shelves, each once.
  const paper = document.createElement("canvas");
  const context = paper.getContext("2d") as CanvasRenderingContext2D | null;
  const pen = context && typeof context.fillText === "function" ? context : null;
  const style = getComputedStyle(canvas);
  const families = {
    sans: style.getPropertyValue("--t-font-sans").trim() || "sans-serif",
    mono: style.getPropertyValue("--t-font-mono").trim() || "monospace",
  };
  const maxSize = Math.min(4096, Number(g.getParameter(g.MAX_TEXTURE_SIZE)) || 2048);
  let cells = new Map<string, Cell>();
  let widths = new Map<string, number>();
  let scale = 1;
  let shelf = { x: 0, y: 0, h: 0 };
  let height = 0;
  /** Whether the texture must be sent whole: the atlas started over or grew. */
  let whole = false;
  /** The cells drawn since the last upload, sent one by one. */
  let fresh: { x: number; y: number; w: number; h: number }[] = [];

  // A new measure after each reset: names fitted with the widths of the
  // fonts before (`recordFit`, cached per measure) are fitted again.
  const measureOf = (): Measure => (text, kind) => {
    const key = `${kind}\n${text}`;
    const known = widths.get(key);
    if (known !== undefined) return known;
    let w = Number.NaN;
    if (pen) {
      const size = PLAN_TYPE[kind].size;
      pen.font = fontOf(kind, size * RESOLUTION, families);
      w = Number(pen.measureText?.(text)?.width) / RESOLUTION;
    }
    const width = Number.isFinite(w) && w > 0 ? w : estimate(text, kind);
    widths.set(key, width);
    return width;
  };
  let measure = measureOf();

  const keyOf = (kind: NameKind, lines: string[], halo: boolean) =>
    `${kind}\n${halo ? "halo" : "text"}\n${lines.join("\n")}`;

  /** Room for a name in the atlas, drawing it there; false when it is full.
   * A name wider than the atlas is drawn smaller in its own cell, so one long
   * name never makes every other name less sharp. */
  const place = (kind: NameKind, lines: string[], block: Block, halo: boolean): boolean => {
    const key = keyOf(kind, lines, halo);
    if (cells.has(key)) return true;
    const wide = (block.x1 - block.x0) * RESOLUTION * scale;
    const r = RESOLUTION * scale * Math.min(1, (ATLAS_WIDTH - 2) / wide);
    const w = Math.ceil((block.x1 - block.x0) * r);
    const h = Math.ceil((block.y1 - block.y0) * r);
    if (shelf.x + w > ATLAS_WIDTH) shelf = { x: 0, y: shelf.y + shelf.h + 1, h: 0 };
    if (shelf.y + h > maxSize) return false;
    const cell = { x: shelf.x, y: shelf.y, w, h };
    shelf.x += w + 1;
    shelf.h = Math.max(shelf.h, h);
    let next = height || 256;
    while (next < shelf.y + shelf.h) next *= 2;
    if (next !== height && pen) {
      // A taller atlas keeps what was drawn: copy it over.
      const old = height ? pen.getImageData?.(0, 0, ATLAS_WIDTH, height) : null;
      paper.width = ATLAS_WIDTH;
      paper.height = next;
      if (old) pen.putImageData?.(old, 0, 0);
    }
    if (next !== height) whole = true;
    height = next;
    if (pen) {
      const type = PLAN_TYPE[kind];
      pen.save?.();
      pen.beginPath?.();
      pen.rect?.(cell.x, cell.y, cell.w, cell.h);
      pen.clip?.();
      pen.font = fontOf(kind, type.size * r, families);
      pen.textBaseline = "alphabetic";
      pen.fillStyle = "#fff";
      pen.strokeStyle = "#fff";
      pen.lineWidth = HALO * r;
      pen.lineJoin = "round";
      lines.forEach((line, i) => {
        // A record's name starts flush with its tower's foundation: its ink,
        // not the glyph's side bearing, at the start of the block.
        const bearing =
          kind === "record" ? Number(pen.measureText?.(line)?.actualBoundingBoxLeft) : 0;
        const x = cell.x - block.x0 * r + (Number.isFinite(bearing) ? bearing : 0);
        const y = cell.y + (i * type.line - block.y0) * r;
        if (halo) pen.strokeText(line, x, y);
        pen.fillText(line, x, y);
      });
      pen.restore?.();
    }
    cells.set(key, {
      u0: cell.x / ATLAS_WIDTH,
      u1: (cell.x + cell.w) / ATLAS_WIDTH,
      v0: cell.y,
      v1: cell.y + cell.h,
    });
    fresh.push(cell);
    return true;
  };

  const restart = () => {
    cells = new Map();
    shelf = { x: 0, y: 0, h: 0 };
    height = 0;
    if (pen) {
      paper.width = ATLAS_WIDTH;
      paper.height = 256;
      pen.clearRect?.(0, 0, ATLAS_WIDTH, 256);
    }
    whole = true;
    fresh = [];
  };

  /** Every name of this frame in the atlas; when they do not all fit, the
   * atlas starts over with only them, drawn smaller where it must. */
  const ensure = (names: NameQuad[]) => {
    const all = () =>
      names.every(
        (n) =>
          (!n.halo || place(n.kind, n.lines, n.block, true)) &&
          place(n.kind, n.lines, n.block, false),
      );
    if (all()) return;
    restart();
    while (!all() && scale > 1 / 8) {
      scale /= 2;
      restart();
    }
  };

  /** Sends the atlas to the texture: whole when it started over or grew,
   * otherwise only the cells drawn since. */
  const upload = () => {
    if (!whole && !fresh.length) return;
    g.bindTexture(g.TEXTURE_2D, texture);
    g.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    try {
      if (whole) g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, paper);
      else
        for (const c of fresh) {
          const pixels = pen?.getImageData?.(c.x, c.y, c.w, c.h);
          if (pixels) g.texSubImage2D(g.TEXTURE_2D, 0, c.x, c.y, g.RGBA, g.UNSIGNED_BYTE, pixels);
        }
    } catch {
      // A canvas without a 2D context has nothing to upload.
    }
    whole = false;
    fresh = [];
    g.generateMipmap(g.TEXTURE_2D);
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR_MIPMAP_LINEAR);
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, g.LINEAR);
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE);
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE);
  };

  let alive = true;
  return {
    get measure() {
      return measure;
    },
    reset() {
      widths = new Map();
      measure = measureOf();
      scale = 1;
      restart();
    },
    draw(names, width, h) {
      if (!alive || !names.length) return;
      ensure(names);
      upload();
      const data: number[] = [];
      const quad = (n: NameQuad, cell: Cell, colour: Rgb) => {
        const v0 = cell.v0 / height;
        const v1 = cell.v1 / height;
        const [a, b, c, d] = n.corners;
        // Upper left, upper right, lower right, lower left; the atlas runs
        // downwards, so the top of the letters is at v0.
        const corner = (q: [number, number, number], u: number, v: number) =>
          data.push(q[0], q[1], q[2], u, v, colour[0], colour[1], colour[2]);
        corner(a, cell.u0, v0);
        corner(b, cell.u1, v0);
        corner(c, cell.u1, v1);
        corner(a, cell.u0, v0);
        corner(c, cell.u1, v1);
        corner(d, cell.u0, v1);
      };
      for (const n of names) {
        if (n.halo) {
          const cell = cells.get(keyOf(n.kind, n.lines, true));
          if (cell) quad(n, cell, n.halo);
        }
        const cell = cells.get(keyOf(n.kind, n.lines, false));
        if (cell) quad(n, cell, n.colour);
      }
      if (!data.length) return;
      g.viewport(0, 0, width, h);
      g.useProgram(program);
      g.bindBuffer(g.ARRAY_BUFFER, buffer);
      g.bufferData(g.ARRAY_BUFFER, new Float32Array(data), g.DYNAMIC_DRAW);
      // The city's program may have left other attributes switched on.
      const most = Number(g.getParameter(g.MAX_VERTEX_ATTRIBS)) || 0;
      const mine = [attribute.pos, attribute.uv, attribute.colour];
      for (let i = 0; i < most; i += 1) if (!mine.includes(i)) g.disableVertexAttribArray(i);
      const stride = 8 * 4;
      const bind = (loc: number, size: number, offset: number) => {
        if (loc < 0) return;
        g.enableVertexAttribArray(loc);
        g.vertexAttribPointer(loc, size, g.FLOAT, false, stride, offset * 4);
      };
      bind(attribute.pos, 3, 0);
      bind(attribute.uv, 2, 3);
      bind(attribute.colour, 3, 5);
      g.activeTexture(g.TEXTURE0);
      g.bindTexture(g.TEXTURE_2D, texture);
      g.uniform1i(atlasAt, 0);
      // On the ground, under every building in front.
      g.enable(g.DEPTH_TEST);
      g.depthFunc(g.LEQUAL);
      g.depthMask(false);
      g.enable(g.BLEND);
      g.blendFunc(g.ONE, g.ONE_MINUS_SRC_ALPHA);
      g.drawArrays(g.TRIANGLES, 0, data.length / 8);
      g.disable(g.BLEND);
      g.depthMask(true);
      g.depthFunc(g.LESS);
    },
    dispose() {
      if (!alive) return;
      alive = false;
      // Give the atlas's memory back at once rather than with the element.
      paper.width = paper.height = 0;
      if (!g.isContextLost?.()) {
        g.deleteBuffer(buffer);
        g.deleteTexture(texture);
        g.deleteProgram(program);
        g.deleteShader(vs);
        g.deleteShader(fs);
      }
    },
  };
}
