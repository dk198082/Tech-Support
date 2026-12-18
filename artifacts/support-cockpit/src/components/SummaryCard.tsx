import type { HTMLAttributes, ReactNode } from "react";
import { ChevronDown } from "lucide-react";

/** Native disclosure keeps editors mounted, so folding never discards a draft. */
export function SummaryCard({ collapsible = false, as: Tag = "section", heading, children, className = "", ...props }: {
  collapsible?: boolean;
  as?: "section" | "div";
  heading: ReactNode;
  children: ReactNode;
} & HTMLAttributes<HTMLElement>) {
  if (!collapsible) return <Tag className={className} {...props}>{heading}{children}</Tag>;
  return <details className={`td-summary-fold ${className}`} {...props}>
    <summary>
      {heading}
      <ChevronDown className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
    </summary>
    {children}
  </details>;
}
