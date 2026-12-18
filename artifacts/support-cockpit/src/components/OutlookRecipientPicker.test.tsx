import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  OutlookRecipientPicker,
  emptyRecipientDrafts,
  emptyRecipientState,
  type RecipientDraftState,
  type RecipientState,
} from "./OutlookRecipientPicker";

const mocks = vi.hoisted(() => ({
  error: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: { error: mocks.error },
}));

const OPTIONS = [
  { address: "sanjay.pathak@tiniusolsen.com", label: "Sanjay Pathak", detail: "Engineering", kind: "internal" as const },
  { address: "bobby.tait@tiniusolsen.com", label: "Bobby Tait", detail: "Support", kind: "internal" as const },
  { address: "brenda.thomas@tiniusolsen.com", label: "Brenda Thomas", detail: "Finance", kind: "internal" as const },
  { address: "customer@example.com", label: "Customer Contact", detail: "CRM contact", kind: "external" as const },
];

function Harness({
  initialRecipients = emptyRecipientState(),
  isDirectoryError = false,
}: {
  initialRecipients?: RecipientState;
  isDirectoryError?: boolean;
}) {
  const [recipients, setRecipients] = useState<RecipientState>(initialRecipients);
  const [drafts, setDrafts] = useState<RecipientDraftState>(() => emptyRecipientDrafts());
  return (
    <div>
      <OutlookRecipientPicker
        recipients={recipients}
        drafts={drafts}
        options={OPTIONS}
        onRecipientsChange={setRecipients}
        onDraftsChange={setDrafts}
        testIdPrefix="test"
        isDirectoryError={isDirectoryError}
      />
      <button type="button">Outside</button>
    </div>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("OutlookRecipientPicker", () => {
  it("resolves unique initials, keeps ambiguous initials uncommitted, and clears the lookup after selection", () => {
    render(<Harness />);
    const to = screen.getByTestId("test-input-to");

    fireEvent.change(to, { target: { value: "SP" } });
    fireEvent.keyDown(to, { key: "Enter" });
    expect(screen.getByTestId("test-remove-to-sanjay.pathak@tiniusolsen.com")).toBeInTheDocument();
    expect(to).toHaveValue("");

    const cc = screen.getByTestId("test-input-cc");
    fireEvent.change(cc, { target: { value: "BT" } });
    fireEvent.keyDown(cc, { key: "Enter" });
    expect(screen.queryByTestId("test-remove-cc-bobby.tait@tiniusolsen.com")).not.toBeInTheDocument();
    expect(cc).toHaveValue("BT");
    expect(mocks.error).toHaveBeenCalledWith("Choose a recipient", {
      description: '"BT" matches more than one person.',
    });

    fireEvent.click(screen.getByTestId("test-option-cc-bobby.tait@tiniusolsen.com"));
    expect(screen.getByTestId("test-remove-cc-bobby.tait@tiniusolsen.com")).toBeInTheDocument();
    expect(cc).toHaveValue("");
  });

  it("accepts complete direct addresses and moves duplicates to only the actively edited line", () => {
    render(<Harness />);
    const to = screen.getByTestId("test-input-to");
    fireEvent.change(to, { target: { value: "New.Person@Outside.Example" } });
    fireEvent.keyDown(to, { key: "Enter" });
    expect(screen.getByTestId("test-remove-to-New.Person@Outside.Example")).toBeInTheDocument();

    const bcc = screen.getByTestId("test-input-bcc");
    fireEvent.change(bcc, { target: { value: "new.person@outside.example" } });
    fireEvent.keyDown(bcc, { key: "Enter" });
    expect(screen.queryByTestId("test-remove-to-New.Person@Outside.Example")).not.toBeInTheDocument();
    expect(screen.getByTestId("test-remove-bcc-new.person@outside.example")).toBeInTheDocument();
  });

  it("discards transient text on Escape and outside click without removing committed chips", () => {
    render(
      <Harness
        initialRecipients={{
          to: [{ address: "customer@example.com", label: "Customer Contact", kind: "external" }],
          cc: [],
          bcc: [],
        }}
      />,
    );
    const to = screen.getByTestId("test-input-to");
    fireEvent.change(to, { target: { value: "unfinished" } });
    fireEvent.keyDown(document, { key: "Escape" });
    expect(to).toHaveValue("");
    expect(screen.getByTestId("test-remove-to-customer@example.com")).toBeInTheDocument();

    fireEvent.change(to, { target: { value: "another lookup" } });
    fireEvent.pointerDown(screen.getByRole("button", { name: "Outside" }));
    expect(to).toHaveValue("");
    expect(screen.getByTestId("test-remove-to-customer@example.com")).toBeInTheDocument();
  });

  it("offers an explicit option for an address outside the directory", () => {
    render(<Harness isDirectoryError />);
    const to = screen.getByTestId("test-input-to");
    fireEvent.change(to, { target: { value: "new.recipient@outside.example" } });
    fireEvent.click(screen.getByTestId("test-use-address-to"));
    expect(screen.getByTestId("test-remove-to-new.recipient@outside.example")).toBeInTheDocument();
    expect(to).toHaveValue("");
  });

  it("commits complete addresses on blur and outside click instead of discarding them", () => {
    render(<Harness />);
    const to = screen.getByTestId("test-input-to");
    fireEvent.change(to, { target: { value: "typed@outside.example" } });
    fireEvent.blur(to, { relatedTarget: screen.getByTestId("test-input-cc") });
    expect(screen.getByTestId("test-remove-to-typed@outside.example")).toBeInTheDocument();

    const cc = screen.getByTestId("test-input-cc");
    fireEvent.change(cc, { target: { value: "copied@outside.example" } });
    fireEvent.pointerDown(screen.getByRole("button", { name: "Outside" }));
    expect(screen.getByTestId("test-remove-cc-copied@outside.example")).toBeInTheDocument();
  });

  it("preserves a complete address even when it partially matches a different directory address", () => {
    render(<Harness />);
    const to = screen.getByTestId("test-input-to");
    fireEvent.change(to, { target: { value: "pathak@tiniusolsen.com" } });
    fireEvent.keyDown(to, { key: "Enter" });
    expect(screen.getByTestId("test-remove-to-pathak@tiniusolsen.com")).toBeInTheDocument();
    expect(screen.queryByTestId("test-remove-to-sanjay.pathak@tiniusolsen.com")).not.toBeInTheDocument();
  });

  it("supports keyboard suggestion choice and reports directory failure without blocking CRM choices", () => {
    render(<Harness isDirectoryError />);
    const to = screen.getByTestId("test-input-to");
    fireEvent.change(to, { target: { value: "Customer" } });
    expect(screen.getByText("Employee directory is temporarily unavailable.")).toBeInTheDocument();
    fireEvent.keyDown(to, { key: "ArrowDown" });
    fireEvent.keyDown(to, { key: "Enter" });
    expect(screen.getByTestId("test-remove-to-customer@example.com")).toBeInTheDocument();
  });
});