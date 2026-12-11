import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { SearchField } from "./SearchField";

const box = () => screen.getByRole("searchbox", { name: "Search sessions" }).closest("label")!;

describe("SearchField, floating variant", () => {
  it("names the input with its visible label, which stands in the field at rest", () => {
    render(<SearchField variant="floating" label="Search sessions" placeholder="Title …" />);
    const input = screen.getByRole("searchbox", { name: "Search sessions" });
    expect(box()).toHaveClass("t-search", "t-search--floating");
    expect(box()).not.toHaveAttribute("data-filled");
    expect(screen.getByText("Search sessions")).toHaveClass("t-search__label");
    expect(input).toHaveAttribute("placeholder", "Title …");
  });

  it("marks the field filled while it holds a value, controlled or not", async () => {
    function Controlled() {
      const [q, setQ] = useState("");
      return (
        <SearchField variant="floating" label="Search sessions" value={q} onValueChange={setQ} />
      );
    }
    const { unmount } = render(<Controlled />);
    await userEvent.type(screen.getByRole("searchbox"), "abc");
    expect(box()).toHaveAttribute("data-filled");
    await userEvent.clear(screen.getByRole("searchbox"));
    expect(box()).not.toHaveAttribute("data-filled");
    unmount();

    const seen: string[] = [];
    render(
      <SearchField
        variant="floating"
        label="Search sessions"
        defaultValue="x"
        onValueChange={(v) => seen.push(v)}
      />,
    );
    expect(box()).toHaveAttribute("data-filled");
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "" } });
    expect(box()).not.toHaveAttribute("data-filled");
    expect(seen).toEqual([""]);
  });

  it("hands the other variants to facet-ui", () => {
    render(<SearchField label="Search sessions" />);
    expect(box()).toHaveClass("t-search");
    expect(box()).not.toHaveClass("t-search--floating");
  });
});
