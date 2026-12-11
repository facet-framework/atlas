/**
 * The page's title or lead line while editing: the same element, in the same type,
 * that takes typing in place. One line of plain text; Enter moves on to the body.
 *
 * @facet: customization/documents/wiki-plugin
 * @facet-role: related
 */

import { useLayoutEffect, useRef } from "react";

export function EditableLine({
  value,
  label,
  className,
  onChange,
  onDone,
}: {
  value: string;
  /** The accessible name: "Title", "Lead". */
  label: string;
  className?: string;
  onChange: (value: string) => void;
  /** Enter: the caret moves on (to the lead, or into the body). */
  onDone?: () => void;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  // Uncontrolled while typing: the text is set when the value comes from outside.
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && el.textContent !== value) el.textContent = value;
  }, [value]);
  return (
    <span
      ref={ref}
      className={["wiki-line", className].filter(Boolean).join(" ")}
      role="textbox"
      aria-label={label}
      aria-multiline="false"
      tabIndex={0}
      contentEditable="plaintext-only"
      suppressContentEditableWarning
      spellCheck
      onInput={(event) =>
        onChange((event.currentTarget.textContent ?? "").replace(/\n/g, " "))
      }
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          onDone?.();
        }
      }}
    />
  );
}
