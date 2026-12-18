import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AttachmentsTab } from "./AttachmentsTab";

const listAttachmentsMock = vi.fn();
const requestUploadMock = vi.fn();
const completeUploadMock = vi.fn();

vi.mock("@workspace/api-client-react", () => ({
  useListCaseAttachments: (...args: unknown[]) => listAttachmentsMock(...args),
  requestCaseAttachmentUpload: (...args: unknown[]) => requestUploadMock(...args),
  completeCaseAttachmentUpload: (...args: unknown[]) => completeUploadMock(...args),
  getListCaseAttachmentsQueryKey: (caseId: string) => [`/api/cases/${caseId}/attachments`],
}));

function renderTab(emailMessages: React.ComponentProps<typeof AttachmentsTab>["emailMessages"] = []) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <AttachmentsTab caseId="CASE-1042" emailMessages={emailMessages} />
    </QueryClientProvider>,
  );
}

describe("AttachmentsTab", () => {
  beforeEach(() => {
    listAttachmentsMock.mockReturnValue({
      data: [],
      isLoading: false,
      isError: false,
    });
    requestUploadMock.mockResolvedValue({
      attachmentId: "stored-attachment-1",
      uploadURL: "https://storage.example.test/upload",
    });
    completeUploadMock.mockResolvedValue({
      id: "stored-attachment-1",
      caseId: "CASE-1042",
      name: "diagnostic.txt",
      sizeBytes: 4,
      contentType: "text/plain",
      uploadedBy: "Agent",
      uploadedAt: "2026-08-28T12:00:00.000Z",
    });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, status: 200 }));
  });

  it("links email attachments to the authorized case attachment viewer", () => {
    renderTab([{
          id: "message-1",
          from: "Customer",
          fromEmail: "customer@example.com",
          direction: "inbound",
          timestamp: "Aug 19, 2026 10:00 AM",
          subject: "Logs",
          body: "See attached.",
          isRead: true,
          attachments: [{
            id: "attachment-1",
            name: "diagnostic-log.pdf",
            contentType: "application/pdf",
            source: "email",
            emailId: "message-1",
          }],
        }]);

    expect(screen.getByTestId("attachment-view-attachment-1")).toHaveAttribute(
      "href",
      "/api/email/CASE-1042/messages/message-1/attachments/attachment-1/view",
    );
    expect(screen.getByTestId("attachment-view-attachment-1")).toHaveAttribute("target", "_blank");
  });

  it("saves a dropped file through the same persistent upload flow", async () => {
    renderTab();
    const file = new File(["logs"], "diagnostic.txt", { type: "text/plain" });

    fireEvent.drop(screen.getByTestId("attachment-dropzone"), {
      dataTransfer: { files: [file] },
    });

    await waitFor(() => expect(requestUploadMock).toHaveBeenCalledWith("CASE-1042", {
      name: "diagnostic.txt",
      size: 4,
      contentType: "text/plain",
    }));
    expect(fetch).toHaveBeenCalledWith(
      "https://storage.example.test/upload",
      expect.objectContaining({ method: "PUT", body: file }),
    );
    await waitFor(() => expect(completeUploadMock).toHaveBeenCalledWith(
      "CASE-1042",
      { attachmentId: "stored-attachment-1" },
    ));
  });

  it("saves a chosen file through the persistent upload flow", async () => {
    renderTab();
    const file = new File(["logs"], "diagnostic.txt", { type: "text/plain" });

    fireEvent.change(screen.getByTestId("input-attachments"), {
      target: { files: [file] },
    });

    await waitFor(() => expect(completeUploadMock).toHaveBeenCalledWith(
      "CASE-1042",
      { attachmentId: "stored-attachment-1" },
    ));
  });

  it("opens previously saved case files through the protected viewer", () => {
    listAttachmentsMock.mockReturnValue({
      data: [{
        id: "stored-attachment-1",
        caseId: "CASE-1042",
        name: "diagnostic.txt",
        sizeBytes: 4,
        contentType: "text/plain",
        uploadedBy: "Agent",
        uploadedAt: "2026-08-28T12:00:00.000Z",
      }],
      isLoading: false,
      isError: false,
    });

    renderTab();

    expect(screen.getByTestId("attachment-view-stored-attachment-1")).toHaveAttribute(
      "href",
      "/api/cases/CASE-1042/attachments/stored-attachment-1/view",
    );
  });
});