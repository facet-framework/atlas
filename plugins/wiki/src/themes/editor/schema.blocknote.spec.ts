import aliases from "../../../internal/wiki/locales/de.json";
import { componentOf } from "./schema";

describe("componentOf", () => {
  it("reads the component from the English key", () => {
    expect(componentOf("component: table\nrecord: a")).toBe("table");
  });

  it("reads the component from the legacy key listed in the alias file", () => {
    expect(componentOf(`${aliases.selectors.component}: table`)).toBe("table");
  });

  it("returns an empty name when the YAML names no component", () => {
    expect(componentOf("record: a")).toBe("");
  });
});
