/**
 * PinnedArticleStrip — unit tests
 *
 * Covers:
 *  - Strip renders with the correct testid
 *  - Article title and root-cause badge are displayed
 *  - Steps are rendered in the expanded (default) state
 *  - Collapse toggle hides the article body
 *  - Expand toggle shows the article body again
 *  - Dismiss button calls onDismiss
 *
 * Note: the root-cause badge shows the first 3 characters of the rootCause
 * (e.g. "Sof" for "Software"). The dismiss button testid is per-article-id:
 * data-testid="btn-dismiss-pinned-{article.id}".
 */

import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { PinnedArticleStrip } from "./PinnedArticleStrip";
import type { KBEntry } from "../lib/types";

// ---------------------------------------------------------------------------
// Stub framer-motion so animations are transparent in tests
// ---------------------------------------------------------------------------

vi.mock("framer-motion", () => ({
  motion: {
    div: ({
      children,
      ...rest
    }: React.HTMLAttributes<HTMLDivElement> & { children?: React.ReactNode }) => (
      <div {...rest}>{children}</div>
    ),
  },
  AnimatePresence: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
}));

// ---------------------------------------------------------------------------
// Fixture
// ---------------------------------------------------------------------------

const ARTICLE: KBEntry = {
  id: "art-42",
  caseId: "case-42",
  caseTitle: "Printer not responding after Windows update",
  rootCause: "Software",
  category: "Hardware",
  summary: "Rolling back the driver resolves the issue.",
  steps: [
    { id: "s1", text: "Open Device Manager" },
    { id: "s2", text: "Rollback the printer driver" },
    { id: "s3", text: "Restart the machine" },
  ],
  createdAt: "2026-01-10",
};

const ARTICLE_NO_STEPS: KBEntry = {
  ...ARTICLE,
  id: "art-43",
  steps: [],
};

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

// The component accepts `articles: KBEntry[]` and `onDismiss: (id: string) => void`.
// The dismiss button testid is `btn-dismiss-pinned-${article.id}`.
// The root-cause badge renders the first 3 characters of rootCause (e.g. "Sof" for "Software").

describe("PinnedArticleStrip — rendering", () => {
  it("renders the strip container with the correct testid", () => {
    render(<PinnedArticleStrip articles={[ARTICLE]} onDismiss={vi.fn()} />);
    expect(screen.getByTestId("pinned-article-strip")).toBeInTheDocument();
  });

  it("displays the article title", () => {
    render(<PinnedArticleStrip articles={[ARTICLE]} onDismiss={vi.fn()} />);
    expect(
      screen.getByText("Printer not responding after Windows update"),
    ).toBeInTheDocument();
  });

  it("displays the root-cause badge text (first 3 chars of rootCause)", () => {
    render(<PinnedArticleStrip articles={[ARTICLE]} onDismiss={vi.fn()} />);
    // rootCause "Software" → badge label "Sof"
    expect(screen.getByText("Sof")).toBeInTheDocument();
  });

  it("renders all steps in the expanded (default) state", () => {
    render(<PinnedArticleStrip articles={[ARTICLE]} onDismiss={vi.fn()} />);
    expect(screen.getByTestId("pinned-step-1")).toBeInTheDocument();
    expect(screen.getByTestId("pinned-step-2")).toBeInTheDocument();
    expect(screen.getByTestId("pinned-step-3")).toBeInTheDocument();
  });

  it("shows the step text content", () => {
    render(<PinnedArticleStrip articles={[ARTICLE]} onDismiss={vi.fn()} />);
    expect(screen.getByText("Open Device Manager")).toBeInTheDocument();
    expect(screen.getByText("Rollback the printer driver")).toBeInTheDocument();
    expect(screen.getByText("Restart the machine")).toBeInTheDocument();
  });

  it("shows a fallback message when the article has no steps", () => {
    render(<PinnedArticleStrip articles={[ARTICLE_NO_STEPS]} onDismiss={vi.fn()} />);
    expect(
      screen.getByText("No steps listed for this article."),
    ).toBeInTheDocument();
  });
});

describe("PinnedArticleStrip — collapse / expand toggle", () => {
  it("renders the toggle button", () => {
    render(<PinnedArticleStrip articles={[ARTICLE]} onDismiss={vi.fn()} />);
    expect(screen.getByTestId("btn-toggle-pinned-article")).toBeInTheDocument();
  });

  it("hides the article body (steps) when the toggle is clicked once", () => {
    render(<PinnedArticleStrip articles={[ARTICLE]} onDismiss={vi.fn()} />);

    // Steps are visible before collapsing
    expect(screen.getByTestId("pinned-step-1")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("btn-toggle-pinned-article"));

    // After collapsing, steps must no longer be in the DOM
    expect(screen.queryByTestId("pinned-step-1")).not.toBeInTheDocument();
    expect(screen.queryByTestId("pinned-step-2")).not.toBeInTheDocument();
    expect(screen.queryByTestId("pinned-step-3")).not.toBeInTheDocument();
  });

  it("shows the article body again when the toggle is clicked a second time", () => {
    render(<PinnedArticleStrip articles={[ARTICLE]} onDismiss={vi.fn()} />);

    // Collapse
    fireEvent.click(screen.getByTestId("btn-toggle-pinned-article"));
    expect(screen.queryByTestId("pinned-step-1")).not.toBeInTheDocument();

    // Expand
    fireEvent.click(screen.getByTestId("btn-toggle-pinned-article"));
    expect(screen.getByTestId("pinned-step-1")).toBeInTheDocument();
  });

  it("still shows the article title in the header after collapsing", () => {
    render(<PinnedArticleStrip articles={[ARTICLE]} onDismiss={vi.fn()} />);

    fireEvent.click(screen.getByTestId("btn-toggle-pinned-article"));

    // Title row is always visible regardless of collapsed state
    expect(
      screen.getByText("Printer not responding after Windows update"),
    ).toBeInTheDocument();
  });
});

describe("PinnedArticleStrip — dismiss button", () => {
  it("renders the dismiss button with the correct testid", () => {
    render(<PinnedArticleStrip articles={[ARTICLE]} onDismiss={vi.fn()} />);
    // Dismiss testid is btn-dismiss-pinned-${article.id}
    expect(
      screen.getByTestId(`btn-dismiss-pinned-${ARTICLE.id}`),
    ).toBeInTheDocument();
  });

  it("calls onDismiss when the dismiss button is clicked", () => {
    const onDismiss = vi.fn();
    render(<PinnedArticleStrip articles={[ARTICLE]} onDismiss={onDismiss} />);

    fireEvent.click(screen.getByTestId(`btn-dismiss-pinned-${ARTICLE.id}`));

    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(onDismiss).toHaveBeenCalledWith(ARTICLE.id);
  });

  it("does not call onDismiss when a step is clicked", () => {
    const onDismiss = vi.fn();
    render(<PinnedArticleStrip articles={[ARTICLE]} onDismiss={onDismiss} />);

    fireEvent.click(screen.getByTestId("pinned-step-1"));

    expect(onDismiss).not.toHaveBeenCalled();
  });
});
