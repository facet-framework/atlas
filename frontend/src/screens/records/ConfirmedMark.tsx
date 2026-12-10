/** The check that says the owner confirmed a scenario, or every scenario of a
 * record: drawn inside a coverage square, cell or dot, whose orange or green
 * stays the test coverage. */

import { useText } from "../text";

type Box = { x: number; y: number; size: number };

/** The check's path inside a square of `size` at `x`, `y`. */
export function checkPath({ x, y, size }: Box): string {
  const u = size / 14;
  return `M${x + 3.6 * u} ${y + 7.2 * u}L${x + 6 * u} ${y + 9.6 * u}L${x + 10.4 * u} ${y + 4.6 * u}`;
}

// @facet: workspace/hosting/confirmed-check
// @facet-role: primary
/** The check inside an SVG square, e.g. a mosaic's cell. */
export function CheckPath({ box }: { box: Box }) {
  return <path className="t-b-check" d={checkPath(box)} data-testid="confirmed-check" />;
}

// @facet: workspace/hosting/confirmed-check
// @facet-role: primary
/** The check filling an HTML square or dot it is drawn into. */
export function CheckGlyph() {
  return (
    <svg className="t-b-check-svg" viewBox="0 0 14 14" aria-hidden="true">
      <CheckPath box={{ x: 0, y: 0, size: 14 }} />
    </svg>
  );
}

// @facet: workspace/hosting/confirmed-check
// @facet-role: primary
/** A record's check where the record is not itself a square: a small green
 * square with the check, after its coverage. */
export function RecordCheck() {
  const text = useConfirmedText();
  return (
    <span
      className="t-b-proof__check"
      role="img"
      aria-label={text.record}
      title={text.record}
      data-testid="record-confirmed"
    >
      <CheckGlyph />
    </span>
  );
}

/** What the check says, for names and legends. */
export function useConfirmedText() {
  const { t, plural } = useText();
  return {
    record: t("ui.screens-records.confirmedmark-every-scenario-confirmed-owner"),
    scenario: t("ui.screens-records.confirmedmark-confirmed-owner"),
    count: (n: number) => plural("ui.screens-records.confirmedmark-count-confirmed-owner", n),
  };
}
