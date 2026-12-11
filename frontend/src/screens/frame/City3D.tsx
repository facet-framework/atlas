/** The product city in WebGL: districts, one building per capability, one
 * storey per record and one window per scenario. Frames are drawn on demand
 * only — input, a camera flight, a resize, a theme change or new data — and
 * the context is given back when the city leaves the page. Without WebGL, or
 * once its context is lost, it draws nothing and says so (`loseWebGL`), so the
 * page shows another view. */

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { useText } from "../text";
import { loseWebGL } from "./webgl";
import {
  CITY_MODES,
  CITY_MODE_LABEL,
  CITY_MODE_NAMES,
  CITY_MODE_TIPS,
  type CityMode,
} from "./cityMode";
import { Button, IconButton, Segment, reducedMotion } from "@facet-tools/ui";
import { ratioPercent } from "../../share";

import { pctText } from "./charts";
import { createRenderer, type Renderer } from "./gl3d";
import type { DomainView, FeatureView, ScenarioState } from "./model";
import {
  PLAN_TYPE,
  blockOf,
  cornersOf,
  estimate,
  floorsOnScreen,
  nameAt,
  nameSeen,
  namesApart,
  namesOnScreen,
  type Block,
  type NameView,
  type ScreenName,
} from "./names3d";
import { createNameLayer, type NameLayer, type NameQuad } from "./nameLayer3d";
import {
  VIEW,
  between,
  buildWorld,
  eyeOf,
  farDistance,
  countStates,
  homeView,
  homeCamera,
  levelOf,
  meshOf,
  planTint,
  flatOf,
  detailOf,
  medianTint,
  areasAt,
  RECORDS_PITCH,
  recordsDistance,
  axesOf,
  orbit,
  paletteOf,
  pan,
  pathOf,
  placeName,
  pick,
  pinsOf,
  placeAtCentre,
  probeFloor,
  project,
  roofOf,
  shareOf,
  viewOfPlace,
  clearOfBuildings,
  viewProjection,
  windowColour,
  windowSpots,
  zoomAt,
  zoomTo,
  wheelZoom,
  chosenAt,
  scenarioAt,
  scenarioLabelAt,
  storeySpots,
  type WheelGesture,
  type Camera,
  type Level,
  type Palette,
  type Place,
  type Spot,
  type Vec3,
  type World,
} from "./scene3d";
import { StoreyLegend } from "./StoreyLegend";
import {
  NOT_MEASURED,
  storeyCount,
  storeyLabel,
  storeyTotalText,
  type StoreyLens,
} from "./storeyLens";
import { cablesAt, cablesOf, wireMeshOf, wiringView, type Cable3D } from "./wiring3d";

const STATE_NAME: Record<string, string> = {
  open: "ui.screens-frame.city3d-open",
  proven: "ui.screens-frame.city3d-test-named",
  unbacked: "ui.screens-frame.city3d-unbacked",
};

const STATE_WINDOWS: Record<string, string> = {
  open: "ui.screens-frame.city3d-count-open",
  proven: "ui.screens-frame.city3d-count-test-named",
  unbacked: "ui.screens-frame.city3d-count-unbacked",
};

export type City3DProps = {
  lens?: StoreyLens;
  domains: DomainView[];
  features: FeatureView[];
  /** The chosen record, if any: its storey is marked. */
  selected: string | null;
  /** In Towers mode, the chosen scenario of the chosen record: its storey is marked. */
  selectedScenario?: string | null;
  /** Chooses a record, or in Towers mode at "Records" one of its scenarios. */
  onSelect?: (id: string | null, scenario?: string) => void;
  onOpenDomain?: (id: string) => void;
  onOpenCapability?: (domain: string, capability: string) => void;
  /** `hover`: only the place under the pointer and the chosen one are named. */
  names?: "always" | "hover";
  /** Lighten the windows, and towers' storeys, whose scenario carries media. */
  media?: boolean;
  /** Where capabilities are named: below their block, as the plan names
   * them, or on a pin over their roof. Areas are always named below their plate. */
  labels?: "tag" | "pin";
  /** A control the page adds below the city's own, as its width switch. */
  extraControl?: ReactNode;
  /** A building per capability, or a tower per record; without `onMode`
   * the city offers no switch. */
  mode?: CityMode;
  onMode?: (mode: CityMode) => void;
};

/** A press that moves less than this many pixels is a click. */
const CLICK_SLOP = 5;
const BUTTON_ZOOM = 1 / 0.75;
const KEY_ZOOM = 1 / 0.82;
const WHEEL_ZOOM = 0.0012;
const FLIGHT_MS = 700;
const TURN = Math.PI / 4;
const STATES: ScenarioState[] = ["proven", "open", "unbacked"];

type Overlay = {
  level: Level;
  yaw: number;
  /** Tilt in degrees; below zero the eye is under the street. */
  pitch: number;
  zoom: number;
  /** How much of the plan the view is, from 0 (the city) to 1 (the plan). */
  flat: number;
  /** How much of the storeys' detail shows, from 0 ("Areas") to 1. */
  detail: number;
  names: ScreenName[];
  pins: Spot[];
  probe: string;
  /** The cables lit by the chosen or hovered building, as `from>to` building keys. */
  wired: string;
};

const EMPTY: Overlay = {
  level: "mid",
  yaw: 0,
  pitch: 0,
  zoom: 1,
  flat: 1,
  detail: 1,
  names: [],
  pins: [],
  probe: "",
  wired: "",
};
/** The scene's colours from the tokens around the canvas, in the dark mode
 * when the nearest `data-t-mode` says so, as for the plan's CSS. */
function readPalette(cv: HTMLCanvasElement): Palette {
  const style = getComputedStyle(cv);
  const dark = cv.closest("[data-t-mode]")?.getAttribute("data-t-mode") === "dark";
  return paletteOf((name) => style.getPropertyValue(name), dark);
}

/** The district and building under the pointer; a storey stands for its building. */
function hoveredOf(world: World, place: Place | null) {
  if (!place || !placeExists(world, place)) return { district: -1, building: -1 };
  if (place.kind === "district") return { district: place.index, building: -1 };
  const building =
    place.kind === "building" ? place.index : (world.floors[place.index]?.building ?? -1);
  return { district: -1, building };
}

/** Which districts and buildings carry the choice: the chosen place, or the chosen record's. */
function chosenOf(
  world: World,
  place: Place | null,
  selected: string | null,
  scenario: string | null = null,
) {
  const floor = selected ? world.floors.find((f) => f.feature.id === selected) : undefined;
  if (floor) {
    // A chosen scenario marks its storey of the tower, the rest stays as it is.
    const at =
      world.mode === "towers" && scenario ? floor.feature.scenarioIds?.indexOf(scenario) : -1;
    return {
      district: floor.district,
      building: floor.building,
      floor: floor.index,
      storey: at ?? -1,
    };
  }
  if (!place) return { district: -1, building: -1, floor: -1, storey: -1 };
  if (place.kind === "district")
    return { district: place.index, building: -1, floor: -1, storey: -1 };
  if (place.kind === "building")
    return {
      district: world.buildings[place.index].district,
      building: place.index,
      floor: -1,
      storey: -1,
    };
  const f = world.floors[place.index];
  return { district: f.district, building: f.building, floor: f.index, storey: place.storey ?? -1 };
}

// @facet: registry/coverage/product-city
// @facet-role: related
export function City3D(props: City3DProps) {
  const { domains, features, selected, lens = "tests" } = props;
  const text = useText();
  const { t, plural } = text;
  const mode = props.mode ?? "buildings";
  const world = useMemo(
    () => buildWorld(domains, features, lens, mode),
    [domains, features, lens, mode],
  );
  const probe = useMemo(() => probeFloor(world), [world]);
  const cables = useMemo(() => cablesOf(world), [world]);
  /** The wiring under the street; off until switched on. */
  const [wiring, setWiring] = useState(false);
  const [failed, setFailed] = useState(false);
  const [place, setPlace] = useState<Place | null>(null);
  const [hover, setHover] = useState<{ place: Place; x: number; y: number } | null>(null);
  const [overlay, setOverlay] = useState<Overlay>(EMPTY);
  const [said, setSaid] = useState("");
  const listId = useId();
  // What each mode builds, as the radios' description, not only on hover.
  // The segment draws the radios, so the description is tied on once drawn.
  const modeId = useId();
  const modes = useRef<HTMLDivElement>(null);
  useEffect(() => {
    for (const radio of modes.current?.querySelectorAll("[data-value]") ?? [])
      radio.setAttribute("aria-describedby", `${modeId}-${radio.getAttribute("data-value")}`);
  });
  const keysId = useId();

  const scene = useRef<HTMLDivElement>(null);
  const map = useRef<HTMLDivElement>(null);
  const [full, setFull] = useState(false);
  const canvas = useRef<HTMLCanvasElement | null>(null);
  /** The row at the foot on the right, measured for the pins. */
  const tools = useRef<HTMLDivElement>(null);
  const renderer = useRef<Renderer | null>(null);
  const nameLayer = useRef<NameLayer | null>(null);
  /** The area name under the pointer or in focus, drawn in the signal colour
   * as the plan draws a hovered name. */
  const litName = useRef(-1);
  /** The names seen in the last frame, with their blocks and that frame's
   * view, for the scene's own pointer to find the name under it. */
  const seenNames = useRef<{
    names: { name: ScreenName; block: Block }[];
    view: NameView;
  } | null>(null);
  const camera = useRef<Camera | null>(null);
  const home = useRef(100);
  /** The ground point the home view looks at. */
  const homeAt = useRef<Vec3>([0, 0, 0]);
  // Where only the areas are chosen; beyond the tallest building's view.
  const farAt = useRef(115);
  /** True until the reader moves the camera: until then the city keeps fitting its frame. */
  const resting = useRef(true);
  const flight = useRef<{ from: Camera; to: Camera; start: number } | null>(null);
  const raf = useRef(0);
  const palette = useRef<Palette | null>(null);
  const lastOverlay = useRef("");

  // What the next frame reads; refreshed on every render.
  const live = useRef({ world, place, selected, hover, probe, props, wiring, cables });
  useLayoutEffect(() => {
    live.current = { world, place, selected, hover, probe, props, wiring, cables };
  });

  const draw = useCallback(() => {
    const cv = canvas.current;
    const r = renderer.current;
    if (!cv || !r) return;
    const {
      world: w,
      place: p,
      selected: s,
      hover: h,
      probe: pr,
      wiring: wired,
      cables: cs,
    } = live.current;
    // The view goes below the street only where there is wiring to see.
    const belowStreet = wired && cs.length > 0;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cw = Math.max(1, cv.clientWidth);
    const ch = Math.max(1, cv.clientHeight);
    const bw = Math.max(1, Math.round(cw * dpr));
    const bh = Math.max(1, Math.round(ch * dpr));
    if (cv.width !== bw || cv.height !== bh) {
      cv.width = bw;
      cv.height = bh;
    }
    const aspect = cw / ch;
    const homeIs = homeView(w, aspect);
    home.current = homeIs.dist;
    homeAt.current = homeIs.at;
    farAt.current = farDistance(w, aspect);
    if (!camera.current || (resting.current && !flight.current))
      camera.current = homeCamera(home.current, belowStreet, homeAt.current);
    const f = flight.current;
    if (f) {
      const k = Math.min(1, (performance.now() - f.start) / FLIGHT_MS);
      camera.current = between(f.from, f.to, k);
      if (k >= 1) flight.current = null;
    }
    // The plan is measured from the home view of this frame's size.
    if (camera.current.home !== home.current)
      camera.current = { ...camera.current, home: home.current };
    const c = camera.current;
    const level = levelOf(c.dist, farAt.current);
    const flat = flatOf(c);
    const detail = detailOf(c.dist, farAt.current);
    if (!palette.current) palette.current = readPalette(cv);
    const chosen = chosenOf(
      w,
      p && placeExists(w, p) ? p : null,
      s,
      live.current.props.selectedScenario ?? null,
    );
    const matrix = viewProjection(c, aspect);
    const building = chosen.building;
    const hovered =
      h && h.place.kind !== "district" && placeExists(w, h.place) ? placeBuilding(w, h.place) : -1;
    r.draw(
      {
        matrix,
        palette: palette.current,
        flat,
        detail,
        right: axesOf(c).right,
        px: dpr,
        focus: [c.tx, c.ty, c.tz],
        fog: c.dist,
        building,
        floor: chosen.floor,
        district: chosen.district,
        hover: hovered,
        towers: w.mode === "towers",
        hoverFloor: h && h.place.kind === "floor" && placeExists(w, h.place) ? h.place.index : -1,
        // At "Records" a tower's storey is its scenario: only it lights.
        hoverStorey:
          level === "near" && h && h.place.kind === "floor" ? (h.place.storey ?? -1) : -1,
        storey: chosen.storey,
        countLens: w.lens !== "tests",
        media: !!live.current.props.media,
        wiring: belowStreet,
        eye: eyeOf(c),
      },
      bw,
      bh,
    );
    // The test hook: where a click lands on the probe record's building at
    // this level, what it chooses, and where its windows are on the screen.
    let probeText = "";
    if (pr !== null) {
      const floor = w.floors[pr];
      const b = w.buildings[floor.building];
      const d = w.districts[floor.district];
      // A building is hit on its roof.
      const roof = roofOf(b);
      let point: [number, number, number] = [roof[0], roof[1] - 0.03, roof[2]];
      let target: Place = { kind: "building", index: b.index };
      let windows: {
        x: number;
        y: number;
        state: ScenarioState;
        rgb: number[];
      }[] = [];
      let storeys: { storey: number; x: number; y: number; visible: boolean }[] = [];
      if (level === "far") {
        point = [(d.x0 + d.x1) / 2, d.height, (d.z0 + d.z1) / 2];
        target = { kind: "district", index: d.index };
      } else if (floor.tower) {
        // A tower is its record: hit on its roof at every nearer level.
        const t = floor.tower;
        point = [(t.x0 + t.x1) / 2, t.top - 0.03, (t.z0 + t.z1) / 2];
        target = { kind: "floor", index: pr };
        // Its storeys, where a reader points at a scenario.
        storeys = storeySpots(w, c, pr).map((x) => {
          const q = project(matrix, x.point, cw, ch) ?? [-1, -1];
          const inView = q[0] >= 0 && q[0] <= cw && q[1] >= 0 && q[1] <= ch;
          return {
            storey: x.storey,
            x: Math.round(q[0]),
            y: Math.round(q[1]),
            visible: x.visible && inView,
          };
        });
      } else if (level === "near") {
        const spots = windowSpots(w, c, pr);
        // In a count lens every window wears the record's lens colour.
        const lensColour = w.floors[pr].lensColour;
        const lensRgb =
          lensColour == null
            ? null
            : (palette.current!.storeys[lensColour].map((v) => Math.round(v * 255)) as [
                number,
                number,
                number,
              ]);
        windows = spots
          .filter((x) => x.visible)
          .map((x) => {
            const q = project(matrix, x.point, cw, ch) ?? [-1, -1];
            return {
              x: Math.round(q[0]),
              y: Math.round(q[1]),
              state: x.state,
              rgb: lensRgb ?? windowColour(palette.current!, x.state),
            };
          });
        const seen = spots.filter((x) => x.visible);
        const middle = seen[Math.floor(seen.length / 2)] ?? spots[0];
        if (middle) {
          point = middle.point;
          target = { kind: "floor", index: pr };
        }
      }
      const q = project(matrix, point, cw, ch);
      // Whether the top of the tallest building is in the picture.
      const tallest = w.buildings.reduce<(typeof w.buildings)[number] | null>(
        (best, x) => (!best || x.top > best.top ? x : best),
        null,
      );
      const peak = tallest ? project(matrix, [tallest.cx, tallest.top, tallest.cz], cw, ch) : null;
      if (q)
        probeText = JSON.stringify({
          path: pathOf(w, target),
          x: Math.round(q[0]),
          y: Math.round(q[1]),
          windows,
          storeys,
          tcompletetInView:
            !!peak && peak[0] >= 0 && peak[0] <= cw && peak[1] >= 0 && peak[1] <= ch,
        });
    }
    // Named on hover: the place under the pointer is always named, as the chosen one is.
    const lp = live.current.props;
    const under = lp.names === "hover" ? hoveredOf(w, h?.place ?? null) : null;
    const named = {
      district: under && under.district >= 0 ? under.district : chosen.district,
      building: under && under.building >= 0 ? under.building : chosen.building,
    };
    const pinned = lp.labels === "pin";
    // With names on hover, only the place under the pointer and the chosen one.
    const quiet = lp.names === "hover";
    const underFloor = h?.place.kind === "floor" ? h.place.index : -1;
    const names = namesOnScreen(w, c, matrix, cw, ch, {
      // From far only the areas are named.
      capabilities: level !== "far" && !pinned,
      // A tower's record from "Capabilities" in, where its name can be read.
      records: level !== "far",
      measure: nameLayer.current?.measure,
      // At "Records" every name that fits is drawn, however small.
      everyFitted: level === "near",
      // The hovered and the chosen tower are named even where it does not fit.
      featured: [underFloor, chosen.floor].filter((i) => i >= 0),
      shown: quiet
        ? (where, index) =>
            where === "district"
              ? index === named.district || index === chosen.district
              : where === "floor"
                ? index === underFloor || index === chosen.floor
                : index === named.building || index === chosen.building
        : undefined,
    });
    // The names are drawn into the frame, under every building in front; only
    // those that can be seen get their invisible text for links and focus.
    const view = { c, matrix, w: cw, h: ch };
    const layer = nameLayer.current;
    const page = palette.current;
    const seen: ScreenName[] = [];
    const blocks: { name: ScreenName; block: Block }[] = [];
    const quads: NameQuad[] = [];
    const floors = names.length ? floorsOnScreen(w, view) : [];
    const measure = layer ? layer.measure : estimate;
    // No record's name lies over another name.
    const apart = namesApart(
      names.map((n) => ({ name: n, block: blockOf(n.kind, n.lines, measure) })),
    );
    for (const { name: n, block } of apart) {
      // A name with part of its block above the horizon is not drawn, so it
      // is not seen either.
      const corners = cornersOf(n, block, view);
      if (!corners) continue;
      if (nameSeen(w, n, block, view, floors)) {
        seen.push(n);
        blocks.push({ name: n, block });
      }
      if (!layer) continue;
      const area = n.place === "district";
      const signal = area
        ? n.index === chosen.district || n.index === litName.current
        : n.place === "floor"
          ? n.index === chosen.floor
          : n.index === chosen.building;
      quads.push({
        kind: n.kind,
        lines: n.lines,
        block,
        corners,
        colour: signal ? page.signal : area ? page.ink2 : page.rest,
        halo: area ? page.bg : null,
      });
    }
    layer?.draw(quads, bw, bh);
    seenNames.current = { names: blocks, view };
    const switched = !!live.current.props.onMode;
    const pins = pinned
      ? pinsOf(w, c, farAt.current, cw, ch, named.building, {
          mode: switched,
          stacked: switched && window.matchMedia?.("(max-width: 767px)").matches === true,
          foot: tools.current
            ? { w: tools.current.offsetWidth, h: tools.current.offsetHeight }
            : undefined,
        })
      : [];
    const labels = {
      names: seen,
      pins: quiet
        ? pins.filter((x) => x.index === named.building || x.index === chosen.building)
        : pins,
    };
    // The same rule as the shader: a cable lights with either of its buildings.
    const wiredLit = belowStreet
      ? [...new Set([...cablesAt(cs, hovered), ...cablesAt(cs, building)])]
          .sort((a, b) => a.index - b.index)
          .map((x) => `${w.buildings[x.from].key}>${w.buildings[x.to].key}`)
          .join(" ")
      : "";
    const next: Overlay = {
      level,
      yaw: Math.round((c.yaw * 180) / Math.PI),
      pitch: Math.round((c.pitch * 180) / Math.PI),
      zoom: Math.round((home.current / c.dist) * 100) / 100,
      flat: Math.round(flat * 100) / 100,
      detail: Math.round(detail * 100) / 100,
      ...labels,
      probe: probeText,
      wired: wiredLit,
    };
    const sig = JSON.stringify(next);
    if (sig !== lastOverlay.current) {
      lastOverlay.current = sig;
      setOverlay(next);
    }
  }, []);

  const request = useCallback(() => {
    if (raf.current) return;
    const tick = () => {
      raf.current = 0;
      draw();
      // A flight asks for its next frame; a camera at rest asks for none.
      if (flight.current) raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
  }, [draw]);

  const light = useCallback(
    (index: number) => {
      litName.current = index;
      request();
    },
    [request],
  );

  useEffect(() => {
    const host = scene.current;
    if (!host) return;
    const cv = document.createElement("canvas");
    cv.className = "t-a-city3d__canvas";
    cv.setAttribute("aria-hidden", "true");
    host.prepend(cv);
    canvas.current = cv;
    const r = createRenderer(cv);
    if (!r) {
      cv.remove();
      canvas.current = null;
      // Whether WebGL exists is known only once the canvas is in the page.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setFailed(true);
      loseWebGL();
      return;
    }
    renderer.current = r;
    nameLayer.current = createNameLayer(cv);
    // Names drawn before the page's fonts arrived are drawn again in them.
    let open = true;
    void document.fonts?.ready?.then(() => {
      if (!open) return;
      nameLayer.current?.reset();
      lastOverlay.current = "";
      request();
    });
    const lost = (e: Event) => {
      // Asks the browser to give the context back; `loseWebGL` listens for it.
      e.preventDefault();
      r.dispose();
      nameLayer.current?.dispose();
      nameLayer.current = null;
      renderer.current = null;
      setFailed(true);
      loseWebGL(cv);
    };
    cv.addEventListener("webglcontextlost", lost);
    return () => {
      cv.removeEventListener("webglcontextlost", lost);
      open = false;
      if (raf.current) cancelAnimationFrame(raf.current);
      raf.current = 0;
      nameLayer.current?.dispose();
      nameLayer.current = null;
      r.dispose();
      renderer.current = null;
      cv.remove();
      canvas.current = null;
    };
  }, [request]);

  // New data or another theme: new triangles in the theme's colours. The
  // camera stays where the reader left it.
  const [themed, setThemed] = useState(0);
  useEffect(() => {
    const cv = canvas.current;
    if (!cv || !renderer.current) return;
    palette.current ??= readPalette(cv);
    const colours = palette.current;
    renderer.current.setMeshes(
      // A tower wears its storey's colour (`planTint`) as a whole; the
      // buildings' median is only for Buildings mode.
      meshOf(
        world,
        (f) => planTint(colours, f),
        (b) => medianTint(colours, world, b),
      ),
      wireMeshOf(world, cables),
    );
    // The names already in the atlas stay: the letters are drawn white and
    // coloured as they are drawn, and new data only adds names.
    lastOverlay.current = "";
    request();
  }, [world, cables, themed, request]);

  // Drop a choice missing from this city.
  const shown = place && placeExists(world, place) ? place : null;

  useEffect(() => {
    request();
  }, [shown, selected, hover, wiring, props.media, request]);

  // Size and theme.
  useEffect(() => {
    const el = scene.current;
    if (!el) return;
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => request()) : null;
    ro?.observe(el);
    const root = el.closest("[data-t-theme]") ?? document.documentElement;
    const mo =
      typeof MutationObserver !== "undefined"
        ? new MutationObserver(() => {
            palette.current = null;
            setThemed((n) => n + 1);
            request();
          })
        : null;
    mo?.observe(root, {
      attributes: true,
      attributeFilter: ["data-t-theme", "data-t-mode", "class"],
    });
    return () => {
      ro?.disconnect();
      mo?.disconnect();
    };
  }, [request]);

  // Full screen: the browser's own where it has one, so Escape and the
  // browser's controls leave it; otherwise the map covers the window.
  useEffect(() => {
    const onChange = () => setFull(!!map.current && document.fullscreenElement === map.current);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);
  useEffect(() => {
    if (!full || document.fullscreenElement) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") setFull(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [full]);
  useEffect(() => {
    request();
  }, [full, request]);
  const toggleFull = () => {
    const el = map.current;
    if (!el) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen?.();
      return;
    }
    if (full) {
      setFull(false);
      return;
    }
    // A browser that refuses its full screen still gets the covering map.
    if (typeof el.requestFullscreen === "function")
      el.requestFullscreen().then(
        () => setFull(true),
        () => setFull(true),
      );
    else setFull(true);
  };

  /** Camera moves ------------------------------------------------------------------------- */

  const current = () => camera.current ?? homeCamera(home.current, false, homeAt.current);
  const move = useCallback(
    (next: Camera) => {
      flight.current = null;
      resting.current = false;
      camera.current = next;
      request();
    },
    [request],
  );
  const fly = useCallback(
    (goal: Partial<Camera>, rest = false) => {
      const from = camera.current ?? homeCamera(home.current, false, homeAt.current);
      const to = { ...from, ...goal };
      resting.current = rest;
      if (reducedMotion()) {
        flight.current = null;
        camera.current = to;
      } else flight.current = { from, to, start: performance.now() };
      request();
    },
    [request],
  );
  /** The view goes below the street only where there is wiring to see. */
  const belowStreet = wiring && cables.length > 0;
  // Whenever there is no wiring to see any more (switched off, or the time
  // slider took the last cable away), a view left below the street comes back
  // over it: below an opaque street there would be nothing to see.
  useEffect(() => {
    if (belowStreet) return;
    const c = camera.current;
    if (!c || (c.pitch >= VIEW.minPitch && c.ty >= 0)) return;
    fly({ pitch: c.pitch < VIEW.minPitch ? VIEW.pitch : c.pitch, ty: 0 }, resting.current);
  }, [belowStreet, fly]);
  /** The fixed view of a level: centred on the city at the home turn, at the
   * level's distance and tilt; "Records" looks at the storeys from the side.
   * Reset and the level chips share it, whatever the view was panned, turned
   * or tilted to. */
  // Every fixed view sees the city from outside its buildings.
  const levelView = (l: Level): Camera => clearOfBuildings(world, levelGoal(l));
  const levelGoal = (l: Level): Camera => ({
    ...homeCamera(home.current, belowStreet, homeAt.current),
    ...(l === "near" && !belowStreet ? { pitch: RECORDS_PITCH } : {}),
    dist:
      l === "near"
        ? // Records are storeys: close enough to see their windows and choose one.
          recordsDistance(home.current, farAt.current)
        : l === "far"
          ? clampDist(areasAt(farAt.current) * 1.2)
          : home.current,
  });
  const goHome = () => {
    setPlace(null);
    fly(levelView("mid"), true);
    setSaid(
      t("ui.screens-frame.city3d-product-city-areas-areas-capabilities-capabilities", sums(world)),
    );
  };

  const choose = (picked: Place | null) => {
    const w = world;
    const p = picked && chosenAt(picked, levelOf(current().dist, farAt.current));
    setPlace(p);
    if (!p) {
      if (selected) props.onSelect?.(null);
      setSaid("");
      return;
    }
    if (p.kind === "floor") {
      const f = w.floors[p.index];
      const scenario = scenarioAt(f, p.storey);
      if (scenario) props.onSelect?.(f.feature.id, scenario);
      else props.onSelect?.(f.feature.id);
    } else if (selected) props.onSelect?.(null);
    setSaid(placeName(w, p));
    fly(viewOfPlace(w, p, home.current, current()));
  };

  /** Pointer position as −1..1 of the view, y up. */
  const normal = (clientX: number, clientY: number) => {
    const r = (canvas.current ?? scene.current)!.getBoundingClientRect();
    const w = r.width || 1;
    const h = r.height || 1;
    return {
      nx: ((clientX - r.left) / w) * 2 - 1,
      ny: 1 - ((clientY - r.top) / h) * 2,
      aspect: w / h,
      x: clientX - r.left,
      y: clientY - r.top,
    };
  };
  const pickAt = (clientX: number, clientY: number) => {
    const n = normal(clientX, clientY);
    return pick(world, current(), farAt.current, n.nx, n.ny, n.aspect);
  };
  /** The area name under the pointer where nothing stands in front of it. */
  const nameUnder = (clientX: number, clientY: number) => {
    const last = seenNames.current;
    if (!last) return null;
    const n = normal(clientX, clientY);
    return nameAt(world, last.names, last.view, n.x, n.y);
  };
  // The wheel zooms towards the pointer. React adds wheel listeners as
  // passive, and a passive listener cannot keep the page from scrolling.
  useEffect(() => {
    const el = scene.current;
    if (!el || failed) return;
    // One wheel gesture zooms about one point: where the hit flickers at a
    // tower's edge, the next step would otherwise take another anchor.
    let gesture: WheelGesture | null = null;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const n = normal(e.clientX, e.clientY);
      const c = camera.current ?? homeCamera(home.current, false, homeAt.current);
      const step = wheelZoom(
        c,
        Math.exp(-e.deltaY * WHEEL_ZOOM),
        { ...n, now: performance.now() },
        live.current.world,
        gesture,
      );
      gesture = step.gesture;
      move(step.camera);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [failed, move]);

  const pointers = useRef(new Map<number, [number, number]>());
  const drag = useRef<{ moved: number; pan: boolean } | null>(null);
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    scene.current?.focus({ preventScroll: true });
    e.currentTarget.setPointerCapture?.(e.pointerId);
    pointers.current.set(e.pointerId, [e.clientX, e.clientY]);
    drag.current = { moved: 0, pan: e.shiftKey || e.button === 2 || e.button === 1 };
    flight.current = null;
    setHover(null);
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const last = pointers.current.get(e.pointerId);
    if (!last) {
      if (e.pointerType !== "mouse") return;
      const name = nameUnder(e.clientX, e.clientY);
      if ((name?.index ?? -1) !== litName.current) light(name?.index ?? -1);
      e.currentTarget.style.cursor = name ? "pointer" : "";
      const p = name ? null : pickAt(e.clientX, e.clientY);
      const n = normal(e.clientX, e.clientY);
      setHover((h) =>
        !p
          ? null
          : h &&
              h.place.kind === p.kind &&
              h.place.index === p.index &&
              (h.place.kind === "floor" ? h.place.storey : undefined) ===
                (p.kind === "floor" ? p.storey : undefined) &&
              Math.abs(h.x - n.x) < 8 &&
              Math.abs(h.y - n.y) < 8
            ? h
            : { place: p, x: n.x, y: n.y },
      );
      return;
    }
    const dx = e.clientX - last[0];
    const dy = e.clientY - last[1];
    pointers.current.set(e.pointerId, [e.clientX, e.clientY]);
    if (drag.current) drag.current.moved += Math.abs(dx) + Math.abs(dy);
    if (drag.current && drag.current.moved < CLICK_SLOP) return;
    const c = current();
    if (pointers.current.size >= 2) {
      const [a, b] = [...pointers.current.values()];
      const other = [...pointers.current.entries()].find(([id]) => id !== e.pointerId)![1];
      const before = Math.hypot(last[0] - other[0], last[1] - other[1]);
      const after = Math.hypot(a[0] - b[0], a[1] - b[1]);
      if (before > 0 && after > 0) {
        const n = normal((a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
        move(zoomAt(c, after / before, n.nx, n.ny, n.aspect, world));
      }
    } else if (drag.current?.pan || e.shiftKey) move(pan(c, dx, dy, world));
    else move(orbit(c, dx, dy, belowStreet, world));
  };
  const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    const count = pointers.current.size;
    pointers.current.delete(e.pointerId);
    if (count === 1 && drag.current && drag.current.moved < CLICK_SLOP && e.type === "pointerup") {
      const name = nameUnder(e.clientX, e.clientY);
      const d = name ? world.districts[name.index] : undefined;
      if (d) props.onOpenDomain?.(d.id);
      else choose(pickAt(e.clientX, e.clientY));
    }
    if (!pointers.current.size) drag.current = null;
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    const c = current();
    const k = e.key;
    const arrows: Record<string, [number, number]> = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
    };
    if (arrows[k] && e.shiftKey) move(pan(c, -arrows[k][0] * 60, -arrows[k][1] * 60, world));
    else if (arrows[k]) move(orbit(c, arrows[k][0] * 30, arrows[k][1] * 24, belowStreet, world));
    else if (k === "+" || k === "=") move(zoomTo(c, c.dist / KEY_ZOOM, world));
    else if (k === "-" || k === "_") move(zoomTo(c, c.dist * KEY_ZOOM, world));
    else if (k === "0" || k === "Home") goHome();
    else if (k === "Enter") choose(placeAtCentre(world, c, farAt.current));
    else if (k === "Escape") choose(null);
    else return;
    e.preventDefault();
  };

  const zoomBy = (factor: number) => {
    const c = current();
    move(zoomTo(c, c.dist / factor, world));
  };
  const level = overlay.level;
  const toLevel = (l: Level) => fly(levelView(l), l === "mid");
  // The chips are fixed views: the chip already chosen brings its view back
  // too, after the reader panned or turned away from it. The chips are the
  // group's own buttons, so a click is also Enter or Space on one.
  const levels = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const group = levels.current;
    if (!group) return;
    const onClick = (e: MouseEvent) => {
      const chip = (e.target as Element).closest("[aria-checked='true']");
      if (chip && group.contains(chip)) toLevel(level);
    };
    group.addEventListener("click", onClick);
    return () => group.removeEventListener("click", onClick);
  });

  /** The wiring on: the view tilts below the street towards the wired
   * buildings. Without a cable it stays where it is, and the map says why.
   * The wiring off: the effect above brings a view below the street back. */
  const toggleWiring = () => {
    const next = !wiring;
    setWiring(next);
    if (!next) return;
    const goal = wiringView(world, cables, home.current);
    if (goal) fly(goal);
  };

  if (failed) return null;

  const chosen = chosenOf(world, shown, selected, props.selectedScenario ?? null);
  const hovered = hover && placeExists(world, hover.place) ? hover : null;
  const s = sums(world);
  return (
    <>
      <div
        ref={map}
        className="t-a-citymap t-a-city3d"
        data-testid="city-map"
        data-full={full || undefined}
        data-names={props.names ?? "always"}
        data-labels={props.labels ?? "tag"}
      >
        {/** The scene is one focusable group that takes the pointer and the keys
         * itself: a canvas has no parts a reader could tab to. What it draws is
         * in the list below, and its names are buttons of their own. */}
        {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions */}
        <div
          ref={scene}
          className="t-a-city3d__scene"
          role="group"
          // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
          tabIndex={0}
          aria-roledescription={t("ui.screens-frame.city3d-3d-city")}
          aria-label={t(
            "ui.screens-frame.city3d-product-city-areas-areas-capabilities-capabilities",
            s,
          )}
          aria-describedby={keysId}
          data-testid="city"
          data-level={level}
          data-yaw={overlay.yaw}
          data-flat={overlay.flat}
          data-detail={overlay.detail}
          data-zoom={overlay.zoom.toFixed(2)}
          data-chosen={shown ? pathOf(world, shown) : ""}
          data-probe={overlay.probe}
          data-hover={hovered ? "true" : undefined}
          data-pitch={overlay.pitch}
          data-wiring={wiring ? "on" : "off"}
          data-cables={cables.length}
          data-wired={overlay.wired}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onPointerLeave={() => {
            setHover(null);
            if (litName.current >= 0) light(-1);
          }}
          onContextMenu={(e) => e.preventDefault()}
          onKeyDown={onKeyDown}
        />

        {/** The names stand beside the plates and blocks as the plan sets
         * them, in the plan's own type. An area's name is a link to it, as in
         * the plan; a capability's name only names its block. Only names that
         * are shown exist, so nothing hidden can take the keyboard's focus. */}
        <svg className="t-a-city3d__names" aria-hidden={overlay.names.length ? undefined : true}>
          {overlay.names.map((n) => {
            const type = PLAN_TYPE[n.kind];
            const transform = `translate(${n.x} ${n.y}) rotate(${n.angle}) scale(${n.scale})`;
            if (n.place === "district") {
              const d = world.districts[n.index];
              if (!d) return null;
              return (
                <text
                  key={`d-${d.id}`}
                  className="t-a-city__label"
                  transform={transform}
                  role="link"
                  tabIndex={0}
                  data-chosen={chosen.district === n.index || undefined}
                  data-testid={`city-area-${d.id}`}
                  onFocus={() => light(n.index)}
                  onBlur={() => light(-1)}
                  onClick={() => props.onOpenDomain?.(d.id)}
                  onKeyDown={(e) => {
                    if (e.key !== "Enter" && e.key !== " ") return;
                    e.preventDefault();
                    props.onOpenDomain?.(d.id);
                  }}
                >
                  {d.title}
                </text>
              );
            }
            if (n.place === "floor") {
              // A record's name only names its tower, as a capability's
              // name its block: the tower itself takes clicks and Enter.
              const f = world.floors[n.index];
              if (!f) return null;
              return (
                <text
                  key={`f-${f.feature.id}`}
                  className="t-a-city__record"
                  transform={transform}
                  data-chosen={chosen.floor === n.index || undefined}
                  data-testid={`city-record-${f.feature.id}`}
                >
                  {n.lines.map((line, i) => (
                    <tspan key={i} x={0} dy={i ? type.line : 0}>
                      {line}
                    </tspan>
                  ))}
                </text>
              );
            }
            const b = world.buildings[n.index];
            if (!b) return null;
            return (
              <text
                key={`b-${b.key}`}
                className="t-a-city__cap"
                transform={transform}
                data-chosen={chosen.building === n.index || undefined}
                data-testid={`city-cap-${b.key}`}
              >
                {n.lines.map((line, i) => (
                  <tspan key={i} x={0} dy={i ? type.line : 0}>
                    {line}
                  </tspan>
                ))}
              </text>
            );
          })}
        </svg>
        <div className="t-a-city3d__labels">
          {overlay.pins.map(({ index, x, y }) => {
            const b = world.buildings[index];
            if (!b) return null;
            return (
              <button
                key={`p-${b.key}`}
                type="button"
                className="t-a-city3d__pin"
                data-chosen={chosen.building === index || undefined}
                data-testid={`city-cap-${b.key}`}
                style={{ left: x, top: y }}
                onClick={() => props.onOpenCapability?.(b.domain, b.capability)}
              >
                <span className="t-wrap">{b.title}</span>
                <span className="t-meta">
                  {plural("ui.screens-frame.city3d-count-features", b.floors.length)}
                </span>
              </button>
            );
          })}
        </div>

        {hovered ? (
          <div
            className="t-a-city3d__tip t-raised"
            aria-hidden="true"
            data-testid="city-tip"
            style={{ left: hovered.x, top: hovered.y }}
          >
            <Tip world={world} place={hovered.place} lens={lens} cables={wiring ? cables : null} />
          </div>
        ) : null}

        {props.onMode ? (
          <div className="t-a-city3d__mode" data-testid="city-mode" ref={modes}>
            {CITY_MODES.map((m) => (
              <span key={m} id={`${modeId}-${m}`} className="t-sr-only">
                {t(CITY_MODE_TIPS[m])}
              </span>
            ))}
            <Segment
              label={t(CITY_MODE_LABEL)}
              value={mode}
              options={CITY_MODES.map((m) => ({
                value: m,
                label: <span title={t(CITY_MODE_TIPS[m])}>{t(CITY_MODE_NAMES[m])}</span>,
              }))}
              onValueChange={props.onMode}
            />
          </div>
        ) : null}

        <div className="t-a-city3d__top" ref={levels}>
          <Segment
            label={t("ui.screens-frame.city3d-detail")}
            value={level}
            options={[
              { value: "far" as Level, label: t("ui.screens-frame.city3d-areas") },
              { value: "mid" as Level, label: t("ui.screens-frame.city3d-capabilities") },
              { value: "near" as Level, label: t("ui.screens-frame.city3d-records") },
            ]}
            onValueChange={toLevel}
          />
        </div>

        {/* Reset, the compass and the map's controls, left to right along the
            foot of the scene. */}
        <div className="t-a-city3d__tools" ref={tools}>
          <Button size="small" icon="fit" data-testid="city-fit" onClick={goHome}>
            {t("ui.screens-frame.city3d-reset")}
          </Button>
          <span className="t-a-city3d__compass" aria-hidden="true">
            <svg
              width="22"
              height="22"
              viewBox="0 0 24 24"
              style={{ transform: `rotate(${overlay.yaw}deg)` }}
            >
              <path d="M12 2.5l3.2 9.5H8.8z" className="t-a-city3d__north" />
              <path d="M12 21.5l-3.2-9.5h6.4z" className="t-a-city3d__south" />
            </svg>
          </span>
          <div
            className="t-a-city3d__bar t-raised"
            role="toolbar"
            aria-label={t("ui.screens-frame.city3d-map-controls")}
          >
            <IconButton
              icon="zoomIn"
              label={t("ui.screens-frame.city3d-zoom")}
              size="small"
              data-testid="city-zoom-in"
              onClick={() => zoomBy(BUTTON_ZOOM)}
            />
            <IconButton
              icon="zoomOut"
              label={t("ui.screens-frame.city3d-zoom-out")}
              size="small"
              data-testid="city-zoom-out"
              onClick={() => zoomBy(1 / BUTTON_ZOOM)}
            />
            <IconButton
              icon="rotateLeft"
              label={t("ui.screens-frame.city3d-turn-left")}
              size="small"
              data-testid="city-turn-left"
              onClick={() =>
                fly(clearOfBuildings(world, { ...current(), yaw: current().yaw + TURN }))
              }
            />
            <IconButton
              icon="rotateRight"
              label={t("ui.screens-frame.city3d-turn-right")}
              size="small"
              data-testid="city-turn-right"
              onClick={() =>
                fly(clearOfBuildings(world, { ...current(), yaw: current().yaw - TURN }))
              }
            />
            <IconButton
              icon={full ? "collapse" : "expand"}
              label={t(
                full
                  ? "ui.screens-frame.city3d-leave-full-screen"
                  : "ui.screens-frame.city3d-full-screen",
              )}
              size="small"
              data-testid="city-full-screen"
              onClick={toggleFull}
            />
            {full ? null : props.extraControl}
          </div>
        </div>

        <div className="t-a-city3d__modes">
          {wiring && !cables.length ? (
            <p
              className="t-a-city3d__note t-raised t-meta"
              role="status"
              data-testid="city-no-cables"
            >
              {t("ui.screens-frame.city3d-no-record-depends-record-another-capability")}
            </p>
          ) : null}
          <div
            className="t-a-city3d__switches t-raised"
            role="group"
            aria-label={t("ui.screens-frame.city3d-city-view-switches")}
          >
            <Button
              size="small"
              variant="quiet"
              icon="network"
              pressed={wiring}
              data-testid="city-wiring"
              onClick={toggleWiring}
            >
              {t("ui.screens-frame.city3d-wiring")}
            </Button>
          </div>
        </div>

        <p id={keysId} className="t-sr">
          {t("ui.screens-frame.city3d-drag-turn-shift-drag-right-drag")}
        </p>
        <div className="t-sr" data-testid="city-list" id={listId}>
          <ul aria-label={t("ui.screens-frame.city3d-city")}>
            {world.districts.map((d) => (
              <li key={d.id}>
                {`${d.title}: ${plural("ui.screens-frame.city3d-count-capabilities", d.buildings.length)}, ${plural(
                  "ui.screens-frame.city3d-count-records",
                  d.records,
                )}, ${t("ui.screens-frame.city3d-share-test-named", { share: pctText(share100(d), t) })}`}
                <ul>
                  {d.buildings.map((bi) => {
                    const b = world.buildings[bi];
                    return (
                      <li key={b.key}>
                        {`${b.title}: ${plural("ui.screens-frame.city3d-count-features", b.floors.length)}${stateCounts(
                          world,
                          lens === "tests" ? b.floors : [],
                          plural,
                        )}${wiring ? wiredTo(world, cables, b.index, t) : ""}`}
                        {b.floors.length ? (
                          <ul>
                            {b.floors.map((fi) => {
                              const f = world.floors[fi];
                              return (
                                <li key={f.feature.id}>
                                  {lens !== "tests"
                                    ? storeyLabel(f.feature, lens, text)
                                    : `${f.feature.label ?? f.feature.id}: ${
                                        f.windows.length
                                          ? f.windows.map((x) => t(STATE_NAME[x])).join(", ")
                                          : t("ui.screens-frame.city3d-no-scenarios")
                                      }`}
                                </li>
                              );
                            })}
                          </ul>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              </li>
            ))}
          </ul>
        </div>
        <p className="t-sr" aria-live="polite">
          {said}
        </p>
      </div>
      {lens !== "tests" ? (
        <>
          <StoreyLegend features={features} lens={lens}>
            {level !== "far" ? (
              // Nearer than "Areas" the drift dot is drawn in every lens; the
              // count colour takes the place of the lifecycle's hatching.
              <span className="t-row" style={{ gap: 6 }}>
                <span className="t-a-legend__drift" /> {t("ui.screens-frame.city3d-drift")}
              </span>
            ) : null}
          </StoreyLegend>
          {wiring ? (
            <div className="t-a-legend t-meta" data-testid="city-legend">
              <CableLegend cables={cables.length} />
            </div>
          ) : null}
        </>
      ) : (
        <div
          className="t-a-legend t-meta"
          aria-label={t("ui.screens-frame.city3d-legend")}
          data-testid="city-legend"
          data-level={mode === "towers" ? "towers" : level === "far" ? "areas" : "storeys"}
        >
          {level === "far" || mode === "towers" ? (
            // At "Areas" each building wears its median storey's share with a
            // test, the colour `cityMix` gives it (the ramp's tokens and
            // interpolation are the shader's); its height is its records.
            <>
              <span className="t-row" style={{ gap: 6 }}>
                <span className="t-a-legend__ramp" /> {t("ui.screens-frame.city3d-test-0-100")}
              </span>
              {level === "far" ? (
                <span className="t-row" style={{ gap: 6 }}>
                  <span className="t-a-legend__plan t-a-legend__plan--wash" />{" "}
                  {t("ui.screens-frame.city3d-planned")}
                </span>
              ) : null}
              <span className="t-row" style={{ gap: 6 }}>
                <span className="t-a-legend__swatch t-a-legend__none" />{" "}
                {t("ui.screens-frame.city3d-no-scenarios")}
              </span>
              {level !== "far" ? (
                // Nearer than "Areas" a tower carries the storeys' marks: the
                // planned and the retired hatching, and the drift dot on top.
                <>
                  <span className="t-row" style={{ gap: 6 }}>
                    <span className="t-a-city3d__hatch" data-kind="planned" />{" "}
                    {t("ui.screens-frame.city3d-planned")}
                  </span>
                  <span className="t-row" style={{ gap: 6 }}>
                    <span className="t-a-city3d__hatch" data-kind="deprecated" />{" "}
                    {t("ui.screens-frame.city3d-deprecated")}
                  </span>
                  <span className="t-row" style={{ gap: 6 }}>
                    <span className="t-a-legend__drift" /> {t("ui.screens-frame.city3d-drift")}
                  </span>
                </>
              ) : null}
              <span>
                {mode === "towers"
                  ? t("ui.screens-frame.city3d-height-scenarios")
                  : t("ui.screens-frame.city3d-height-records")}
              </span>
            </>
          ) : (
            // Nearer, the storeys are grey and the windows carry the states.
            <>
              {STATES.map((st) => (
                <span key={st} className="t-row" style={{ gap: 6 }}>
                  <span className="t-a-city3d__pane" data-state={st} /> {t(STATE_NAME[st])}
                </span>
              ))}
              <span className="t-row" style={{ gap: 6 }}>
                <span className="t-a-city3d__hatch" data-kind="planned" />{" "}
                {t("ui.screens-frame.city3d-planned")}
              </span>
              <span className="t-row" style={{ gap: 6 }}>
                <span className="t-a-city3d__hatch" data-kind="deprecated" />{" "}
                {t("ui.screens-frame.city3d-deprecated")}
              </span>
              <span className="t-row" style={{ gap: 6 }}>
                <span className="t-a-legend__drift" /> {t("ui.screens-frame.city3d-drift")}
              </span>
              <span>{t("ui.screens-frame.city3d-storey-feature-window-scenario")}</span>
            </>
          )}
          {wiring ? <CableLegend cables={cables.length} /> : null}
        </div>
      )}
    </>
  );
}

/** What the wiring adds to the legend: what a cable is, and how many there are. */
function CableLegend({ cables }: { cables: number }) {
  const { t, plural } = useText();
  return (
    <span className="t-row" style={{ gap: 6 }} data-testid="city-legend-cable">
      <span className="t-a-city3d__cable" /> {t("ui.screens-frame.city3d-cable-dependency")}
      {" · "}
      {plural("ui.screens-frame.city3d-count-cables", cables)}
    </span>
  );
}

/** What the pointer rests on: a building's records, the states of their storeys
 * and, with the wiring shown, its cables. */
function Tip({
  world,
  place,
  lens,
  cables,
}: {
  world: World;
  place: Place;
  lens: StoreyLens;
  cables: Cable3D[] | null;
}) {
  const text = useText();
  const { plural } = text;
  if (place.kind === "district") {
    const d = world.districts[place.index];
    return (
      <>
        <strong className="t-wrap">{d.title}</strong>
        <span className="t-meta">{plural("ui.screens-frame.city3d-count-records", d.records)}</span>
      </>
    );
  }
  const floor = place.kind === "floor" ? world.floors[place.index] : null;
  const b = world.buildings[floor ? floor.building : place.index];
  const wires = cables ? cablesAt(cables, b.index).length : 0;
  const cableLine = wires ? (
    <span className="t-meta" data-testid="city-tip-cables">
      {plural("ui.screens-frame.city3d-count-cables", wires)}
    </span>
  ) : null;
  if (!floor && lens !== "tests") {
    const counts = b.floors.flatMap((fi) => {
      const count = storeyCount(world.floors[fi].feature, lens);
      return count == null ? [] : [count];
    });
    return (
      <>
        <strong className="t-wrap">{b.title}</strong>
        <span className="t-meta">
          {counts.length
            ? storeyTotalText(
                text,
                lens,
                counts.reduce((sum, count) => sum + count, 0),
              )
            : text.t(NOT_MEASURED)}
        </span>
        {cableLine}
      </>
    );
  }
  // A tower's storey is a scenario: its id under the record's, and its own
  // state in place of the record's.
  const scenario = floor
    ? scenarioAt(floor, place.kind === "floor" ? place.storey : undefined)
    : null;
  const scenarioLabel = floor
    ? scenarioLabelAt(floor, place.kind === "floor" ? place.storey : undefined)
    : null;
  const storey = place.kind === "floor" ? (place.storey ?? -1) : -1;
  // In a count lens the windows wear the lens colour; their states are not told.
  const windows =
    lens !== "tests"
      ? []
      : scenario && floor
        ? floor.windows.slice(storey, storey + 1)
        : floor
          ? floor.windows
          : b.floors.flatMap((fi) => world.floors[fi].windows);
  const c = countStates(windows);
  return (
    <>
      <strong className="t-wrap">
        {floor && lens !== "tests"
          ? storeyLabel(floor.feature, lens, text)
          : floor
            ? (floor.feature.label ?? floor.feature.id)
            : b.title}
      </strong>
      {scenario ? (
        <span
          className={scenarioLabel ? "t-a-city3d__scenario" : "t-mono t-a-city3d__scenario"}
          data-testid="city-tip-scenario"
        >
          {scenarioLabel ?? scenario}
        </span>
      ) : null}
      {floor ? null : (
        <span className="t-meta">
          {plural("ui.screens-frame.city3d-count-features", b.floors.length)}
        </span>
      )}
      <span className="t-a-city3d__states">
        {STATES.filter((s) => c[s]).map((s) => (
          <span key={s} className="t-meta" data-state={s}>
            <i aria-hidden="true" />
            {scenario ? text.t(STATE_NAME[s]) : plural(STATE_WINDOWS[s], c[s])}
          </span>
        ))}
      </span>
      {cableLine}
    </>
  );
}

/** The buildings a building is wired to, for the list read aloud. */
function wiredTo(
  world: World,
  cables: Cable3D[],
  building: number,
  t: ReturnType<typeof useText>["t"],
) {
  const names = cablesAt(cables, building).map(
    (c) => world.buildings[c.from === building ? c.to : c.from].title,
  );
  return names.length
    ? `, ${t("ui.screens-frame.city3d-wired-names", { names: names.join(", ") })}`
    : "";
}

function placeExists(world: World, p: Place) {
  if (p.kind === "district") return !!world.districts[p.index];
  if (p.kind === "building") return !!world.buildings[p.index];
  return !!world.floors[p.index];
}

function placeBuilding(world: World, p: Place) {
  return p.kind === "building" ? p.index : p.kind === "floor" ? world.floors[p.index].building : -1;
}

function clampDist(d: number) {
  return Math.max(VIEW.minDist, Math.min(VIEW.maxDist, d));
}

function share100(x: { scenarios: number; proven: number }) {
  return x.scenarios ? ratioPercent(shareOf(x)) : null;
}

function sums(world: World) {
  return {
    areas: world.districts.length,
    capabilities: world.buildings.length,
    records: world.floors.length,
  };
}

function stateCounts(world: World, floors: number[], plural: ReturnType<typeof useText>["plural"]) {
  const c = countStates(floors.flatMap((fi) => world.floors[fi].windows));
  const parts = STATES.filter((s) => c[s]).map((s) => plural(STATE_WINDOWS[s], c[s]));
  return parts.length ? `, ${parts.join(", ")}` : "";
}
