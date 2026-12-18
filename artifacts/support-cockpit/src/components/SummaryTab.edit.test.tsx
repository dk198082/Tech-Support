import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Case, CaseFieldEdits, ResolutionDraft } from "../lib/types";
import { SummaryTab } from "./SummaryTab";
const host = vi.hoisted(() => ({ embedded: false }));
vi.mock("../lib/outlook-workspace", () => ({ isOutlookWorkspace: () => host.embedded }));
vi.mock("@workspace/api-client-react", () => ({
  useGetCaseLatestUpdateSource: () => ({ data: undefined, isFetching: false, isError: false }),
}));

// The recommendation has its own API/state tests; isolate the existing editor tests.
vi.mock("./RecommendedNextStepCard", () => ({
  RecommendedNextStepCard: ({ fallbackText }: { fallbackText: string }) => <section aria-label="Recommended next step">{fallbackText}</section>,
}));

afterEach(() => { cleanup(); host.embedded = false; });

const caseData = {
  id: "CASE-42",
  title: "Support case",
  accountId: "account-1",
  contactId: null,
  assetId: null,
  priority: "MEDIUM",
  status: "In Progress",
  slaSecondsRemaining: 3600,
  description: "",
  category: "Other",
  owner: "Bobby Tait",
  assignedTo: "Bobby Tait",
  nextActionBy: "",
  createdAt: "2026-08-20",
  modifiedAt: "2026-08-20",
  aiSummary: "The customer reported an intermittent login issue.",
  latestUpdate: "A diagnostic session is scheduled for tomorrow.",
  customer: "Example Customer",
  contact: "",
  phone: "",
  asset: "",
  serialNumber: "",
} as Case;

function renderSummary({
  onSummarySave = vi.fn(async () => undefined),
  fieldEdits = {},
  resolutionDraft,
  isClosed = false,
}: {
  onSummarySave?: (field: "aiSummary" | "latestUpdate", value: string) => Promise<void>;
  fieldEdits?: CaseFieldEdits;
  resolutionDraft?: ResolutionDraft | null;
  isClosed?: boolean;
} = {}) {
  return {
    onSummarySave,
    ...render(
      <SummaryTab
        caseData={caseData}
        fieldEdits={fieldEdits}
        onSummarySave={onSummarySave}
        latestUpdate={caseData.latestUpdate}
        resolutionDraft={resolutionDraft}
        isClosed={isClosed}
      />,
    ),
  };
}

describe("SummaryTab editable AI content", () => {
  it("collapses Outlook email and resolution sections by default, keeping the main summary open", async () => {
    host.embedded = true;
    const view = renderSummary();
    expect(screen.getByTestId("card-resolution-draft").tagName).toBe("DETAILS");
    expect(screen.getByTestId("card-resolution-draft")).not.toHaveAttribute("open");
    expect(screen.getByTestId("overview-email-chain").tagName).toBe("DETAILS");
    expect(screen.getByTestId("overview-email-chain")).not.toHaveAttribute("open");
    expect(screen.getByTestId("card-ai-summary").tagName).toBe("DIV");
    expect(screen.getByTestId("text-ai-summary")).toBeVisible();
    const updates = screen.getByTestId("card-latest-updates");
    expect(updates.tagName).toBe("DETAILS");
    expect(updates).not.toHaveAttribute("open");
    await userEvent.click(updates.querySelector("summary")!);
    await userEvent.click(screen.getByTestId("btn-edit-latest-updates"));
    await userEvent.type(screen.getByTestId("input-latest-updates"), " Unsaved update");
    await userEvent.click(updates.querySelector("summary")!);
    await userEvent.click(updates.querySelector("summary")!);
    expect(screen.getByTestId("input-latest-updates")).toHaveValue(`${caseData.latestUpdate} Unsaved update`);
    await userEvent.click(screen.getByTestId("card-resolution-draft").querySelector("summary")!);
    await userEvent.click(screen.getByTestId("btn-edit-resolution-draft"));
    await userEvent.type(screen.getByTestId("input-resolution-draft-summary"), "Draft to retain");
    await userEvent.click(screen.getByTestId("card-resolution-draft").querySelector("summary")!);
    await userEvent.click(screen.getByTestId("card-resolution-draft").querySelector("summary")!);
    expect(screen.getByTestId("input-resolution-draft-summary")).toHaveValue("Draft to retain");
    view.rerender(<SummaryTab caseData={{ ...caseData, id: "CASE-43" }} fieldEdits={{}} onSummarySave={vi.fn()} />);
    expect(screen.getByTestId("card-resolution-draft")).not.toHaveAttribute("open");
    expect(screen.getByTestId("overview-email-chain")).not.toHaveAttribute("open");
    expect(screen.getByTestId("card-latest-updates")).not.toHaveAttribute("open");
  });
  it("omits Latest activity and Case files while keeping updates and resolution", () => {
    renderSummary();
    expect(screen.queryByRole("region", { name: "Latest activity" })).not.toBeInTheDocument();
    expect(screen.queryByText("Latest activity")).not.toBeInTheDocument();
    expect(screen.queryByText("Case files")).not.toBeInTheDocument();
    expect(screen.getByText("Latest Updates")).toBeInTheDocument();
    expect(screen.getByTestId("card-resolution-draft")).toBeInTheDocument();
  });

  it("starts with an empty resolution card and saves a first draft", async () => {
    const onResolutionDraftSave = vi.fn(async () => undefined);
    render(
      <SummaryTab caseData={caseData} fieldEdits={{}} onSummarySave={vi.fn(async () => undefined)}
        resolutionDraft={null} onResolutionDraftSave={onResolutionDraftSave} />,
    );
    expect(screen.getByTestId("card-resolution-draft")).toHaveTextContent("No resolution summary yet.");
    await userEvent.click(screen.getByTestId("btn-edit-resolution-draft"));
    await userEvent.type(screen.getByTestId("input-resolution-draft-summary"), "First saved draft");
    await userEvent.click(screen.getByText("Save"));
    await waitFor(() => expect(onResolutionDraftSave).toHaveBeenCalledWith({
      summary: "First saved draft", steps: [], expectedRevision: null,
    }));
  });

  it("keeps the resolution card read-only for Closed cases", () => {
    renderSummary({ resolutionDraft: { summary: "Saved", steps: ["Step"], revision: 2 }, isClosed: true });
    expect(screen.getByTestId("card-resolution-draft")).toHaveTextContent("Closed cases are read-only.");
    expect(screen.queryByTestId("btn-edit-resolution-draft")).not.toBeInTheDocument();
  });
  it("labels the AI-generated content as a drafted case summary", () => {
    renderSummary();

    expect(screen.getByText("Case summary")).toBeInTheDocument();
    expect(screen.getByText("AI draft")).toBeInTheDocument();
    expect(screen.queryByText("Key Fields")).not.toBeInTheDocument();
  });

  it("lets an agent cancel an AI Summary edit without saving", async () => {
    const user = userEvent.setup();
    const { onSummarySave } = renderSummary();

    await user.click(screen.getByTestId("btn-edit-ai-summary"));
    const input = screen.getByTestId("input-ai-summary");
    fireEvent.change(input, { target: { value: "This should not be saved." } });
    await user.click(screen.getByTestId("btn-cancel-ai-summary"));

    expect(onSummarySave).not.toHaveBeenCalled();
    expect(screen.getByTestId("text-ai-summary")).toHaveTextContent(caseData.aiSummary);
  });

  it("saves an edited Latest Update", async () => {
    const user = userEvent.setup();
    const onSummarySave = vi.fn(async () => undefined);
    renderSummary({ onSummarySave });

    await user.click(screen.getByTestId("btn-edit-latest-updates"));
    const input = screen.getByTestId("input-latest-updates");
    fireEvent.change(input, { target: { value: "Customer confirmed the workaround resolved the incident." } });
    await user.click(screen.getByTestId("btn-save-latest-updates"));

    await waitFor(() => {
      expect(onSummarySave).toHaveBeenCalledWith(
        "latestUpdate",
        "Customer confirmed the workaround resolved the incident.",
      );
    });
    expect(screen.queryByTestId("input-latest-updates")).not.toBeInTheDocument();
  });

  it("keeps the draft visible when saving fails", async () => {
    const user = userEvent.setup();
    const onSummarySave = vi.fn(async () => {
      throw new Error("Could not save this change. Please try again.");
    });
    renderSummary({ onSummarySave });

    await user.click(screen.getByTestId("btn-edit-ai-summary"));
    const input = screen.getByTestId("input-ai-summary");
    fireEvent.change(input, { target: { value: "Agent correction that must remain visible." } });
    await user.click(screen.getByTestId("btn-save-ai-summary"));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("Could not save this change. Please try again.");
    });
    expect(screen.getByTestId("input-ai-summary")).toHaveValue("Agent correction that must remain visible.");
  });
});