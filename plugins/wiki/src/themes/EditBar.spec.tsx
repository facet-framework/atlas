/**
 * Save in the edit bar: while nothing was changed it stays in its place, is
 * unavailable, says why and does nothing; with a change it saves.
 */

import { fireEvent, render, screen } from "@testing-library/react";
import { EditBar } from "./EditBar";

function bar(canSave: boolean) {
  const onSave = jest.fn();
  render(
    <EditBar
      title="Getting started"
      dirty={canSave}
      saving={false}
      canSave={canSave}
      source={false}
      narrow={false}
      onCancel={jest.fn()}
      onSave={onSave}
      onSource={jest.fn()}
      onPick={jest.fn()}
      onCommands={jest.fn()}
    />,
  );
  return { onSave, save: screen.getByRole("button", { name: "Save" }) };
}

it("Save is unavailable and says why while nothing was changed", () => {
  const { onSave, save } = bar(false);
  expect(save).toHaveAttribute("aria-disabled", "true");
  expect(save).toHaveAccessibleDescription("No changes to save");
  expect(screen.getByText("No changes to save")).toBeVisible();
  fireEvent.click(save);
  expect(onSave).not.toHaveBeenCalled();
});

it("Save saves once the page was changed", () => {
  const { onSave, save } = bar(true);
  expect(save).not.toHaveAttribute("aria-disabled");
  expect(save).not.toHaveAccessibleDescription();
  fireEvent.click(save);
  expect(onSave).toHaveBeenCalledTimes(1);
});
