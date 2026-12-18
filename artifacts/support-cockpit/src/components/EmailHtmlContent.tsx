import { useMemo } from "react";
import { sanitizeEmailHtml } from "@workspace/email-content";

// Preserve the existing import path for callers and regression tests.
export { sanitizeEmailHtml } from "@workspace/email-content";

export function EmailHtmlContent({
  html,
  className = "",
  testId,
}: {
  html: string | null | undefined;
  className?: string;
  testId?: string;
}) {
  const safeHtml = useMemo(() => sanitizeEmailHtml(html), [html]);
  return (
    <div
      className={`email-html-content min-w-0 overflow-x-auto break-words leading-relaxed [&_a]:cursor-pointer [&_a]:text-primary [&_a]:underline [&_a]:underline-offset-2 [&_blockquote]:border-l-2 [&_blockquote]:border-[#CBD5E1] [&_blockquote]:pl-3 [&_li]:ml-5 [&_ol]:list-decimal [&_p]:my-2 [&_pre]:whitespace-pre-wrap [&_table]:max-w-full [&_td]:p-1 [&_th]:p-1 [&_ul]:list-disc ${className}`}
      style={{ fontFamily: 'Calibri, "Segoe UI", Arial, sans-serif', fontSize: "14px", lineHeight: 1.5 }}
      data-testid={testId}
      dangerouslySetInnerHTML={{ __html: safeHtml }}
    />
  );
}
