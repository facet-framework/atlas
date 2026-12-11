/**
 * How an Atlas reference looks: in the commands view a chip that says what it
 * points at and, for records and scenarios, how far it is proven, so what it lists
 * is what gets inserted; in the text (`RefView`) the reader's own mention, so the
 * page does not change when it is edited.
 *
 * @facet: customization/documents/wiki-plugin
 * @facet-role: related
 */

import { Dot, Icon } from "@facet-tools/ui";

import { lifecycleTone } from "../model";
import type { Rec, RecordScenario } from "../view";

type ChipProps =
  | { kind: "page"; label: string; broken?: boolean }
  | { kind: "record"; label: string; record?: Rec }
  | {
      kind: "scenario";
      label: string;
      recordId: string;
      scenario?: { record: Rec; scenario: RecordScenario };
    }
  | { kind: "term"; label: string };

export function ChipView(props: ChipProps) {
  switch (props.kind) {
    case "page":
      return (
        <span
          className="wiki-chip"
          data-kind="page"
          data-broken={props.broken || undefined}
        >
          <Icon name={props.broken ? "error" : "file"} size={14} />
          {props.label}
        </span>
      );
    case "record": {
      const record = props.record;
      return (
        <span className="wiki-chip" data-kind="record">
          {record ? <Dot tone={lifecycleTone(record.lifecycle)} /> : null}
          {props.label}
          {record && record.total ? (
            <span className="wiki-chip__ratio">
              {record.proven}/{record.total}
            </span>
          ) : null}
        </span>
      );
    }
    case "scenario": {
      const found = props.scenario;
      return (
        <span
          className="wiki-chip"
          data-kind="scenario"
          data-proven={found ? found.scenario.proven : undefined}
        >
          {found?.scenario.proven ? (
            <Icon name="check" size={14} />
          ) : (
            <Dot tone="warn" open />
          )}
          <span className="wiki-chip__record">
            {props.recordId.split("/").pop()} ›
          </span>
          {props.label}
        </span>
      );
    }
    case "term":
      return (
        <span className="wiki-chip" data-kind="term">
          {props.label}
        </span>
      );
  }
}

/** A reference in the editor's text, drawn the way the reader draws its mention. */
export function RefView(props: ChipProps) {
  switch (props.kind) {
    case "page":
      return (
        <span
          className="wiki-ref"
          data-kind="page"
          data-broken={props.broken || undefined}
        >
          {props.label}
          {props.broken ? (
            <Icon name="error" size={14} className="wiki-ref__mark" />
          ) : null}
        </span>
      );
    case "record": {
      const record = props.record;
      return (
        <span className="wiki-ref" data-kind="record">
          {props.label}
          {record && record.total ? (
            <span
              className="wiki-ref__ratio"
              data-full={record.proven === record.total || undefined}
            >
              {record.proven}/{record.total}
            </span>
          ) : null}
        </span>
      );
    }
    case "scenario": {
      const found = props.scenario;
      return (
        <span
          className="wiki-ref"
          data-kind="scenario"
          data-proven={found?.scenario.proven || undefined}
        >
          <span className="wiki-ref__proof">
            {found?.scenario.proven ? (
              <Icon name="check" size={14} />
            ) : (
              <Dot tone="warn" open />
            )}
          </span>
          {props.label}
        </span>
      );
    }
    case "term":
      return (
        <span className="wiki-ref" data-kind="term">
          {props.label}
        </span>
      );
  }
}
