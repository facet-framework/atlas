/**
 * facet-ui's SearchField with one more variant, `floating`.
 *
 * Built to move into facet-ui unchanged: the props are facet-ui's SearchField
 * props, `default` and `hero` hand over to facet-ui, and the floating variant
 * keeps facet-ui's class names (`t-search`, `t-search--floating`) and uses only
 * public roles.
 *
 * Floating: at rest the field shows its label where the text goes, like a
 * placeholder. While it holds the caret or a value, the label moves up and
 * shrinks to a caption, and the input takes its place. The field keeps its
 * height in both states, so nothing around it moves.
 */

import { forwardRef, useId, useState, type ForwardedRef } from "react";
import {
  Icon,
  SearchField as FacetSearchField,
  type SearchFieldProps as FacetSearchFieldProps,
} from "@facet-tools/ui";

export type SearchFieldProps = Omit<FacetSearchFieldProps, "variant"> & {
  /** `floating` turns the label into a floating label; the placeholder then
   * shows only once the label has moved up and the field is still empty. */
  variant?: FacetSearchFieldProps["variant"] | "floating";
};

// @facet: workspace/controls/floating-search-field
// @facet-role: primary
function FloatingSearchField(
  {
    label,
    value,
    defaultValue,
    placeholder,
    disabled,
    trailing,
    onValueChange,
    onChange,
    hero: _hero,
    variant: _variant,
    className,
    ...rest
  }: SearchFieldProps,
  ref: ForwardedRef<HTMLInputElement>,
) {
  void _hero;
  void _variant;
  const id = useId();
  const [own, setOwn] = useState(defaultValue ?? "");
  const text = value ?? own;
  return (
    <label
      className={["t-search", "t-search--floating", className].filter(Boolean).join(" ")}
      data-filled={text ? "" : undefined}
    >
      <Icon name="search" size={16} />
      <span className="t-search__float">
        <span id={`${id}-label`} className="t-search__label">
          {label}
        </span>
        <input
          ref={ref}
          type="search"
          aria-labelledby={`${id}-label`}
          value={value}
          defaultValue={value === undefined ? defaultValue : undefined}
          placeholder={placeholder}
          disabled={disabled}
          onChange={(e) => {
            if (value === undefined) setOwn(e.target.value);
            (onValueChange ?? onChange)?.(e.target.value);
          }}
          {...rest}
        />
      </span>
      {trailing}
    </label>
  );
}

const Floating = forwardRef(FloatingSearchField);

export const SearchField = forwardRef(function SearchField(
  props: SearchFieldProps,
  ref: ForwardedRef<HTMLInputElement>,
) {
  if (props.variant === "floating") return <Floating {...props} ref={ref} />;
  const { variant, ...rest } = props;
  return <FacetSearchField {...rest} variant={variant} ref={ref} />;
});
