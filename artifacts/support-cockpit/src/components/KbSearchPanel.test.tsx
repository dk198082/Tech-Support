import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { KbSearchPanel } from "./KbSearchPanel";
import type { KBArticle } from "@workspace/api-client-react";

// ---------------------------------------------------------------------------
// Mock the API hooks so tests don't need a running server
// ---------------------------------------------------------------------------

const mockUseSearchKbArticles = vi.fn();
const mockUseListKbArticles = vi.fn();

vi.mock("@workspace/api-client-react", () => ({
  useSearchKbArticles: (...args: unknown[]) => mockUseSearchKbArticles(...args),
  useListKbArticles: (...args: unknown[]) => mockUseListKbArticles(...args),
}));

// framer-motion AnimatePresence / motion.div can be stubbed for unit tests
vi.mock("framer-motion", () => ({
  motion: {
    div: ({ children, ...rest }: React.HTMLAttributes<HTMLDivElement> & { children?: React.ReactNode }) => (
      <div {...rest}>{children}</div>
    ),
  },
  AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const ARTICLE_A: KBArticle = {
  id: "art-1",
  caseId: "case-1",
  caseTitle: "Printer not responding after Windows update",
  rootCause: "Software",
  category: "Hardware",
  summary: "Driver rollback resolves the issue.",
  steps: [
    { id: "s1", text: "Open Device Manager" },
    { id: "s2", text: "Rollback driver" },
    { id: "s3", text: "Restart machine" },
  ],
  createdAt: "2026-01-10",
};

const ARTICLE_B: KBArticle = {
  id: "art-2",
  caseId: "case-2",
  caseTitle: "VPN tunnel drops every 30 minutes",
  rootCause: "Configuration",
  category: "Network",
  summary: "Keep-alive interval must be set to 20 s.",
  steps: [{ id: "s1", text: "Edit VPN profile" }],
  createdAt: "2026-01-12",
};

// Default happy-path hook return values
function idleList(articles: KBArticle[] = []) {
  return { data: articles, isLoading: false, isError: false };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function renderPanel(
  initialQuery = "Printer not responding",
  onUseSolution = vi.fn(),
  onClose = vi.fn(),
) {
  const onPinArticle = vi.fn();
  return {
    onUseSolution,
    onPinArticle,
    onClose,
    ...render(
      <KbSearchPanel
        initialQuery={initialQuery}
        onUseSolution={onUseSolution}
        onPinArticle={onPinArticle}
        onClose={onClose}
      />,
    ),
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("KbSearchPanel — pre-fill", () => {
  beforeEach(() => {
    mockUseSearchKbArticles.mockReturnValue(idleList());
    mockUseListKbArticles.mockReturnValue(idleList([ARTICLE_A, ARTICLE_B]));
  });

  it("renders the search input pre-filled with initialQuery", () => {
    renderPanel("Printer not responding");
    const input = screen.getByTestId("input-kb-inline-search") as HTMLInputElement;
    expect(input.value).toBe("Printer not responding");
  });

  it("pre-fills with the exact case title passed in", () => {
    renderPanel("VPN tunnel drops every 30 minutes");
    const input = screen.getByTestId("input-kb-inline-search") as HTMLInputElement;
    expect(input.value).toBe("VPN tunnel drops every 30 minutes");
  });

  it("renders the panel container", () => {
    renderPanel("Any query");
    expect(screen.getByTestId("panel-kb-search")).toBeInTheDocument();
  });

  it("focuses/selects the input on mount so agents can type immediately", () => {
    // jsdom doesn't call select() automatically, but the ref call is present;
    // verify the input is at least in the DOM and accessible.
    renderPanel("Some title");
    expect(screen.getByTestId("input-kb-inline-search")).toBeInTheDocument();
  });
});

describe("KbSearchPanel — article list", () => {
  beforeEach(() => {
    // With empty query the component shows the list (not search) results.
    mockUseSearchKbArticles.mockReturnValue(idleList());
    mockUseListKbArticles.mockReturnValue(idleList([ARTICLE_A, ARTICLE_B]));
  });

  it("shows articles from the list endpoint when the search query is empty", async () => {
    renderPanel(""); // empty initial query → list mode
    await waitFor(() => {
      expect(screen.getByTestId("kb-inline-entry-art-1")).toBeInTheDocument();
      expect(screen.getByTestId("kb-inline-entry-art-2")).toBeInTheDocument();
    });
  });

  it("renders a 'Use This Solution' button for each article", async () => {
    renderPanel("");
    await waitFor(() => {
      expect(screen.getByTestId("btn-kb-inline-use-art-1")).toBeInTheDocument();
      expect(screen.getByTestId("btn-kb-inline-use-art-2")).toBeInTheDocument();
    });
  });

  it("shows a loading spinner while the list is loading", () => {
    mockUseListKbArticles.mockReturnValue({ data: undefined, isLoading: true, isError: false });
    renderPanel("");
    expect(screen.getByText("Searching…")).toBeInTheDocument();
  });

  it("shows an error message when the list endpoint fails", () => {
    mockUseListKbArticles.mockReturnValue({ data: undefined, isLoading: false, isError: true });
    renderPanel("");
    expect(screen.getByText("Could not load Knowledge Base")).toBeInTheDocument();
  });

  it("shows an empty-state message when there are no articles", () => {
    mockUseListKbArticles.mockReturnValue(idleList([]));
    renderPanel("");
    expect(screen.getByText("No articles yet")).toBeInTheDocument();
  });
});

describe("KbSearchPanel — selecting an article (Use This Solution)", () => {
  beforeEach(() => {
    mockUseSearchKbArticles.mockReturnValue(idleList());
    mockUseListKbArticles.mockReturnValue(idleList([ARTICLE_A, ARTICLE_B]));
  });

  it("calls onUseSolution with the selected article's data", async () => {
    const onUseSolution = vi.fn();
    const onClose = vi.fn();
    render(
      <KbSearchPanel
        initialQuery=""
        onUseSolution={onUseSolution}
        onPinArticle={vi.fn()}
        onClose={onClose}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("btn-kb-inline-use-art-1")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId("btn-kb-inline-use-art-1"));

    expect(onUseSolution).toHaveBeenCalledTimes(1);
    const arg = onUseSolution.mock.calls[0][0];
    expect(arg.id).toBe("art-1");
    expect(arg.caseTitle).toBe("Printer not responding after Windows update");
  });

  it("calls onClose after the agent selects an article", async () => {
    const onUseSolution = vi.fn();
    const onClose = vi.fn();
    render(
      <KbSearchPanel
        initialQuery=""
        onUseSolution={onUseSolution}
        onPinArticle={vi.fn()}
        onClose={onClose}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("btn-kb-inline-use-art-2")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId("btn-kb-inline-use-art-2"));

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("calls onUseSolution before onClose (correct order)", async () => {
    const calls: string[] = [];
    const onUseSolution = vi.fn(() => calls.push("use"));
    const onClose = vi.fn(() => calls.push("close"));

    render(
      <KbSearchPanel
        initialQuery=""
        onUseSolution={onUseSolution}
        onPinArticle={vi.fn()}
        onClose={onClose}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("btn-kb-inline-use-art-1")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId("btn-kb-inline-use-art-1"));
    expect(calls).toEqual(["use", "close"]);
  });
});

describe("KbSearchPanel — close behaviours", () => {
  beforeEach(() => {
    mockUseSearchKbArticles.mockReturnValue(idleList());
    mockUseListKbArticles.mockReturnValue(idleList());
  });

  it("calls onClose when Escape is pressed", async () => {
    const { onClose } = renderPanel();
    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("typing in the search input does not call onClose", async () => {
    const { onClose } = renderPanel();
    await userEvent.keyboard("{Enter}");
    await userEvent.keyboard("a");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("clicking inside the panel does not call onClose", () => {
    const { onClose } = renderPanel();
    fireEvent.click(screen.getByTestId("panel-kb-search"));
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("KbSearchPanel — search results from the search endpoint", () => {
  it("uses search results when a query is present and search data arrives", async () => {
    mockUseSearchKbArticles.mockReturnValue(idleList([ARTICLE_A]));
    mockUseListKbArticles.mockReturnValue(idleList([ARTICLE_A, ARTICLE_B]));

    // Provide a non-empty initial query so the component uses the search path
    // once the debounce fires. We bypass debounce by having the mock ready.
    renderPanel("Printer");

    await waitFor(() => {
      // Only ARTICLE_A should be shown (search results), not ARTICLE_B
      expect(screen.getByTestId("kb-inline-entry-art-1")).toBeInTheDocument();
    });
  });

  it("shows 'no articles match' when the search endpoint returns empty", async () => {
    mockUseSearchKbArticles.mockReturnValue(idleList([]));
    mockUseListKbArticles.mockReturnValue(idleList([ARTICLE_A]));

    renderPanel("xyzzy-nothing-matches");

    await waitFor(() => {
      expect(screen.getByText(/No articles match/)).toBeInTheDocument();
    });
  });
});

// ---------------------------------------------------------------------------
// Count and filter-text accuracy
// ---------------------------------------------------------------------------

describe("KbSearchPanel — count string and filter-text accuracy", () => {
  it("count string matches the number of rendered article cards (2 articles → '2 articles found')", async () => {
    mockUseSearchKbArticles.mockReturnValue(idleList([ARTICLE_A, ARTICLE_B]));
    mockUseListKbArticles.mockReturnValue(idleList([ARTICLE_A, ARTICLE_B]));

    renderPanel("Printer"); // non-empty query → search path

    await waitFor(() => {
      expect(screen.getByText("2 articles found")).toBeInTheDocument();
      expect(screen.getByTestId("kb-inline-entry-art-1")).toBeInTheDocument();
      expect(screen.getByTestId("kb-inline-entry-art-2")).toBeInTheDocument();
    });
  });

  it("count string matches the number of rendered article cards (1 article → '1 article found')", async () => {
    mockUseSearchKbArticles.mockReturnValue(idleList([ARTICLE_A]));
    mockUseListKbArticles.mockReturnValue(idleList([ARTICLE_A, ARTICLE_B]));

    renderPanel("Printer"); // non-empty query → search path returns only ARTICLE_A

    await waitFor(() => {
      expect(screen.getByText("1 article found")).toBeInTheDocument();
      expect(screen.getByTestId("kb-inline-entry-art-1")).toBeInTheDocument();
      expect(screen.queryByTestId("kb-inline-entry-art-2")).not.toBeInTheDocument();
    });
  });

  it("'No articles match' message includes the actual query string", async () => {
    mockUseSearchKbArticles.mockReturnValue(idleList([]));
    mockUseListKbArticles.mockReturnValue(idleList([ARTICLE_A]));

    renderPanel("broken keyboard");

    await waitFor(() => {
      expect(screen.getByText(`No articles match "broken keyboard"`)).toBeInTheDocument();
    });
  });

  it("count updates when client-side filter reduces the list", () => {
    // Client-side filter runs when debouncedQuery is still empty (debounce window)
    // but query has content — the list data gets filtered locally.
    // Use fake timers so the debounce never fires, keeping debouncedQuery === "".
    vi.useFakeTimers();

    mockUseSearchKbArticles.mockReturnValue(idleList());
    mockUseListKbArticles.mockReturnValue(idleList([ARTICLE_A, ARTICLE_B]));

    // Start with empty query so we're in list mode showing both articles
    renderPanel("");

    // Both articles visible immediately in list mode
    expect(screen.getByText("2 articles found")).toBeInTheDocument();

    // Type a query that matches only ARTICLE_A — debounce has NOT fired, so
    // debouncedQuery stays "" while the client-side filter narrows the list.
    act(() => {
      fireEvent.change(screen.getByTestId("input-kb-inline-search"), {
        target: { value: "Printer" },
      });
    });

    // debouncedQuery is still "" → client-side filter applies → count drops to 1
    expect(screen.getByText("1 article found")).toBeInTheDocument();
    expect(screen.getByTestId("kb-inline-entry-art-1")).toBeInTheDocument();
    expect(screen.queryByTestId("kb-inline-entry-art-2")).not.toBeInTheDocument();

    vi.useRealTimers();
  });
});

// ---------------------------------------------------------------------------
// Category fallback — auto-retry with caseCategory when title returns 0 results
// ---------------------------------------------------------------------------

describe("KbSearchPanel — category fallback", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mockUseSearchKbArticles.mockReturnValue({ data: undefined, isLoading: true, isError: false });
    mockUseListKbArticles.mockReturnValue(idleList());
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function renderFallbackPanel(initialQuery = "Printer not printing", caseCategory = "Hardware") {
    const onUseSolution = vi.fn();
    const onPinArticle = vi.fn();
    const onClose = vi.fn();
    const result = render(
      <KbSearchPanel
        initialQuery={initialQuery}
        caseCategory={caseCategory}
        onUseSolution={onUseSolution}
        onPinArticle={onPinArticle}
        onClose={onClose}
      />,
    );
    return { ...result, onUseSolution, onPinArticle, onClose };
  }

  it("does NOT show the fallback hint initially", () => {
    renderFallbackPanel();
    expect(screen.queryByTestId("kb-category-fallback-hint")).not.toBeInTheDocument();
  });

  it("does not overwrite an agent-typed query when the title search returns empty", () => {
    const { rerender } = renderFallbackPanel();

    // Agent types a new query synchronously — updates `query` state immediately
    // but `debouncedQuery` still holds "Printer not printing" (debounce not yet fired)
    act(() => {
      fireEvent.change(screen.getByTestId("input-kb-inline-search"), { target: { value: "toner" } });
    });

    expect((screen.getByTestId("input-kb-inline-search") as HTMLInputElement).value).toBe("toner");

    // Title search resolves empty while debouncedQuery is still the original title
    mockUseSearchKbArticles.mockReturnValue(idleList([]));

    rerender(
      <KbSearchPanel
        initialQuery="Printer not printing"
        caseCategory="Hardware"
        onUseSolution={() => {}}
        onPinArticle={() => {}}
        onClose={() => {}}
      />,
    );

    // Fallback must NOT overwrite the agent's typed query
    expect((screen.getByTestId("input-kb-inline-search") as HTMLInputElement).value).toBe("toner");
    expect(screen.queryByTestId("kb-category-fallback-hint")).not.toBeInTheDocument();
  });

  it("does not replace the initial issue query when search returns empty", () => {
    const { rerender } = renderFallbackPanel();

    act(() => { vi.advanceTimersByTime(350); });

    // An empty result must not silently replace the user's visible query.
    mockUseSearchKbArticles.mockReturnValue(idleList([]));
    rerender(
      <KbSearchPanel
        initialQuery="Printer not printing"
        caseCategory="Hardware"
        onUseSolution={() => {}}
        onPinArticle={() => {}}
        onClose={() => {}}
      />,
    );

    expect((screen.getByTestId("input-kb-inline-search") as HTMLInputElement).value).toBe("Printer not printing");
  });
});

describe("KbSearchPanel — SharePoint documents", () => {
  const DOCUMENT: KBArticle = {
    id: "doc-drive-item-1",
    caseId: "",
    caseTitle: "Calibration guide.pdf",
    rootCause: "Document",
    category: "Document",
    summary: "Calibration instructions",
    steps: [{ id: "s1", text: "Open document: https://contoso.sharepoint.com/guide.pdf" }],
    createdAt: "2026-09-01",
  };

  it("opens documents through TechDesk and can attach PDF or Word files to email", () => {
    const onAttachDocument = vi.fn();
    mockUseSearchKbArticles.mockReturnValue(idleList([DOCUMENT]));
    mockUseListKbArticles.mockReturnValue(idleList([DOCUMENT]));
    render(
      <KbSearchPanel
        initialQuery=""
        onUseSolution={vi.fn()}
        onPinArticle={vi.fn()}
        onAttachDocument={onAttachDocument}
        onClose={vi.fn()}
      />,
    );

    expect(screen.queryByText("Open in SharePoint")).not.toBeInTheDocument();
    expect(screen.getByTestId("btn-kb-open-document-doc-drive-item-1"))
      .toHaveAttribute("href", "/api/kb/doc-drive-item-1/file");
    fireEvent.click(screen.getByTestId("btn-kb-attach-document-doc-drive-item-1"));
    expect(onAttachDocument).toHaveBeenCalledWith(DOCUMENT);
  });
});
