/**
 * The gear and the More sheet's settings button carry a dot while a settings
 * page waits unopened, and none otherwise. Read from the rendered bar.
 */
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { de as uiDe, en as uiEn } from "@facet-tools/ui";
import { MoreSheet, TopBar } from "./Shell";
import { NAV } from "../fixtures/shell";
import { renderInGerman } from "../component-text/testing";
import { de } from "../component-text/de";
import { en } from "../component-text/en";

function bar(settingsFresh?: boolean, onSettings = jest.fn()) {
  return (
    <TopBar
      canBack={false}
      canForward={false}
      stats={{ features: 3, provenPct: null, drift: 0 }}
      roleName="Development"
      mode="dark"
      onSettings={onSettings}
      settingsFresh={settingsFresh}
    />
  );
}

// The door is facet-ui's: the note of a new page comes from the design system's catalogue.
const NEW_EN = uiEn["primitives.appbar.settingsNew"];
const NEW_DE = uiDe["primitives.appbar.settingsNew"];

describe("the settings door", () => {
  it("is described as leading to a new settings page while one waits, and still opens the settings", async () => {
    const onSettings = jest.fn();
    render(bar(true, onSettings));
    const gear = screen.getByRole("button", { name: en["shell.top.settings"] });
    expect(gear).toHaveAccessibleDescription(NEW_EN);
    await userEvent.click(gear);
    expect(onSettings).toHaveBeenCalledTimes(1);
  });

  it("carries no note when nothing waits", () => {
    render(bar(false));
    expect(
      screen.getByRole("button", { name: en["shell.top.settings"] }),
    ).not.toHaveAccessibleDescription(NEW_EN);
  });

  it("puts the same note on the More sheet's settings button", () => {
    const { rerender } = render(
      <MoreSheet
        open
        items={NAV}
        roleName="Development"
        onSettings={() => undefined}
        settingsFresh
      />,
    );
    const sheet = screen.getByRole("dialog");
    expect(within(sheet).getByRole("button", { name: /Settings/ })).toHaveTextContent(NEW_EN);
    rerender(<MoreSheet open items={NAV} roleName="Development" onSettings={() => undefined} />);
    expect(screen.getByRole("button", { name: /Settings/ })).not.toHaveTextContent(NEW_EN);
  });

  it("names the note in German under the German locale", () => {
    renderInGerman(bar(true));
    expect(
      screen.getByRole("button", { name: de["shell.top.settings"] }),
    ).toHaveAccessibleDescription(NEW_DE);
  });
});
