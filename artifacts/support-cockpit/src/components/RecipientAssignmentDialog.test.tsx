import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { RecipientAssignmentDialog } from "./RecipientAssignmentDialog";

const recipients = [
  { address: "btait@tiniusolsen.com", label: "Bobby Tait", kind: "internal" as const },
  { address: "spathak@tiniusolsen.com", label: "Sanjay Pathak", kind: "internal" as const },
];

describe("RecipientAssignmentDialog", () => {
  it.each([
    ["the assigned email", "spathak@tiniusolsen.com"],
    ["the assigned friendly name", "Sanjay Pathak"],
    ["a last-first assigned name", "Pathak, Sanjay"],
  ])("pre-selects a matching option from %s", (_description, assignedTo) => {
    const onConfirm = vi.fn();
    render(
      <RecipientAssignmentDialog
        open
        channel="teams"
        recipients={recipients}
        assignedTo={assignedTo}
        onOpenChange={vi.fn()}
        onConfirm={onConfirm}
      />,
    );

    const option = screen.getByTestId("recipient-assignment-option-spathak@tiniusolsen.com");
    expect(within(option).getByRole("radio")).toBeChecked();
    expect(screen.getByTestId("button-confirm-recipient-assignment")).toBeEnabled();

    fireEvent.click(screen.getByTestId("button-confirm-recipient-assignment"));
    expect(onConfirm).toHaveBeenCalledWith(recipients[1]);
  });

  it("leaves the dialog unselected when the assigned value is not a recipient", () => {
    render(
      <RecipientAssignmentDialog
        open
        channel="email"
        recipients={recipients}
        assignedTo="Unassigned"
        onOpenChange={vi.fn()}
        onConfirm={vi.fn()}
      />,
    );

    expect(screen.getByTestId("button-confirm-recipient-assignment")).toBeDisabled();
  });
});