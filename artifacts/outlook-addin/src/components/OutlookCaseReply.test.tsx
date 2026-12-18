// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
const f = vi.hoisted(() => ({ reply: vi.fn() }));
vi.mock("@/lib/office-host", () => ({ replyInOutlook: f.reply }));
import { OutlookCaseReply } from "./OutlookCaseReply";
afterEach(() => { cleanup(); vi.resetAllMocks(); });
const reference = { messageId: "selected-email", mode: "personal" as const };
it("shows the specific source and replies only after the agent clicks", async () => {
  f.reply.mockResolvedValue(undefined);
  render(<OutlookCaseReply caseId="CASE-01069" reference={reference} subject="Installation question" />);
  expect(screen.getByText("Installation question")).toBeTruthy();
  expect(f.reply).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Reply in Outlook" }));
  await screen.findByText(/Reply opened/);
  expect(f.reply).toHaveBeenCalledWith(reference, "CASE-01069");
});
it("shows mailbox failure without removing the retry action", async () => {
  f.reply.mockRejectedValue(new Error("Mailbox access denied"));
  render(<OutlookCaseReply caseId="CASE-01069" reference={reference} subject="Installation question" />);
  fireEvent.click(screen.getByRole("button", { name: "Reply in Outlook" }));
  await screen.findByText("Mailbox access denied");
  expect((screen.getByRole("button", { name: "Reply in Outlook" }) as HTMLButtonElement).disabled).toBe(false);
});
