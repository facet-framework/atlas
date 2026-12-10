/** What the product city builds from the registry: a building per capability
 * with a storey per record and a window per scenario (`buildings`), or a tower
 * per record with a storey per scenario, each tower one colour (`towers`). */

// @facet: registry/coverage/city-modes
// @facet-role: primary
export const CITY_MODES = ["buildings", "towers"] as const;
export type CityMode = (typeof CITY_MODES)[number];

/** A stored or linked value that is no mode is the first one, Buildings. */
export function cityModeOf(raw: unknown): CityMode {
  return CITY_MODES.find((mode) => mode === raw) ?? "buildings";
}

/** Each mode's name on its segment, and what its storeys and windows are. */
export const CITY_MODE_NAMES = {
  buildings: "ui.screens-frame.citymode-buildings",
  towers: "ui.screens-frame.citymode-towers",
} as const;
export const CITY_MODE_TIPS = {
  buildings: "ui.screens-frame.citymode-one-building-per-capability-storey-per",
  towers: "ui.screens-frame.citymode-one-tower-per-record-storey-per",
} as const;
export const CITY_MODE_LABEL = "ui.screens-frame.citymode-city-shows";
