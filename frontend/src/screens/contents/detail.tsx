import type { ReactNode } from "react";
import { Dialog, Sheet } from "@facet-tools/ui";

export type DetailCardProps = {
  title: ReactNode;
  eyebrow?: ReactNode;
  meta?: ReactNode;
  mobile?: boolean;
  footer?: ReactNode;
  children: ReactNode;
  testId?: string;
  onClose: () => void;
};

/** The detail of one cell or row over the page: a dialog, on a phone a sheet
 * from the bottom. Both take the focus, close on Esc and the scrim, and give
 * the focus back to the element that opened them. */
export function DetailCard(p: DetailCardProps) {
  const dismiss = (open: boolean) => {
    if (!open) p.onClose();
  };
  // The title names the dialog; what it belongs to stands above the content.
  const context =
    p.eyebrow || p.meta ? (
      <p className="t-meta t-wrap">
        {p.eyebrow ? <span className="t-eyebrow">{p.eyebrow}</span> : null}
        {p.eyebrow && p.meta ? " · " : null}
        {p.meta}
      </p>
    ) : null;
  if (p.mobile)
    return (
      <Sheet
        open
        side="bottom"
        title={p.title}
        footer={p.footer}
        data-testid={p.testId}
        onOpenChange={dismiss}
      >
        {context}
        {p.children}
      </Sheet>
    );
  return (
    <Dialog
      open
      title={p.title}
      footer={p.footer}
      data-testid={p.testId}
      className="t-c-dcard"
      onOpenChange={dismiss}
    >
      {context}
      {p.children}
    </Dialog>
  );
}
