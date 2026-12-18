import { useEffect, useState } from "react";
import { Users } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";

export interface AssignmentRecipient {
  address: string;
  label: string;
  kind: "external" | "internal";
}

interface Props {
  open: boolean;
  channel: "email" | "teams";
  recipients: AssignmentRecipient[];
  assignedTo?: string;
  onOpenChange: (open: boolean) => void;
  onConfirm: (recipient: AssignmentRecipient) => void;
}

function nameKey(value: string): string {
  return value
    .toLowerCase()
    .replace(/,/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .sort()
    .join(" ");
}

function matchesAssignedTo(recipient: AssignmentRecipient, assignedTo?: string): boolean {
  const current = assignedTo?.trim();
  if (!current) return false;
  const normalizedAddress = recipient.address.trim().toLowerCase();
  const normalizedAssignedTo = current.toLowerCase();
  return normalizedAddress === normalizedAssignedTo
    || nameKey(recipient.label) === nameKey(current)
    || nameKey(recipient.label) === nameKey(current.replace(/@.*$/, "").replace(/[._-]+/g, " "));
}

export function RecipientAssignmentDialog({
  open,
  channel,
  recipients,
  assignedTo,
  onOpenChange,
  onConfirm,
}: Props) {
  const [selectedAddress, setSelectedAddress] = useState("");

  useEffect(() => {
    if (open) {
      setSelectedAddress(recipients.find(recipient => matchesAssignedTo(recipient, assignedTo))?.address ?? "");
    }
  }, [assignedTo, open, recipients]);

  const selectedRecipient = recipients.find(recipient => recipient.address === selectedAddress);
  const isTeams = channel === "teams";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="w-[calc(100vw-2rem)] max-w-md gap-5"
        data-testid="recipient-assignment-dialog"
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 pr-6">
            <Users className="h-5 w-5 text-primary" />
            Choose the case assignee
          </DialogTitle>
          <DialogDescription>
            {isTeams
              ? "This message is going to multiple colleagues. Choose who should own the internal follow-up."
              : "This email is going to multiple people. Choose who should own the next follow-up."}
          </DialogDescription>
        </DialogHeader>

        <fieldset className="space-y-2" aria-label="Recipient to assign">
          <legend className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Select one recipient
          </legend>
          {recipients.map(recipient => (
            <label
              key={recipient.address}
              className={`flex cursor-pointer items-center gap-3 rounded-lg border px-3 py-2.5 transition-colors ${
                selectedAddress === recipient.address
                  ? "border-primary bg-[#E8EEFF]"
                  : "border-[#E5E5EA] hover:bg-[#F7F8FB]"
              }`}
              data-testid={`recipient-assignment-option-${recipient.address}`}
            >
              <input
                type="radio"
                name="recipient-assignment"
                value={recipient.address}
                checked={selectedAddress === recipient.address}
                onChange={() => setSelectedAddress(recipient.address)}
                className="h-4 w-4 accent-primary"
              />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold text-foreground">
                  {recipient.label || recipient.address}
                </span>
                <span className="block truncate text-xs text-muted-foreground">
                  {recipient.address}
                </span>
              </span>
              {!isTeams && (
                <span
                  className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                    recipient.kind === "internal"
                      ? "bg-[#E8EEFF] text-primary"
                      : "bg-[#EAF8F3] text-[#087F5B]"
                  }`}
                >
                  {recipient.kind === "internal" ? "Internal" : "External"}
                </span>
              )}
            </label>
          ))}
        </fieldset>

        <DialogFooter>
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            data-testid="button-cancel-recipient-assignment"
            className="rounded-md border border-[#D7DBE0] px-3 py-2 text-sm font-semibold text-foreground hover:bg-[#F5F7FA]"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!selectedRecipient}
            onClick={() => {
              if (selectedRecipient) onConfirm(selectedRecipient);
            }}
            data-testid="button-confirm-recipient-assignment"
            className="rounded-md bg-primary px-3 py-2 text-sm font-semibold text-white hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Use selected recipient
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}