import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AccountsReport } from "./AccountsReport";
import type { CrmData } from "../lib/crm";
import type { Case } from "../lib/types";

const crm: CrmData = {
  accounts: [
    {
      id: "account-1",
      name: "Acme Manufacturing",
      accountNumberUs: "400307",
      accountNumberUk: "ABBO02",
    },
    { id: "account-2", name: "Beacon Labs" },
  ],
  contacts: [
    {
      id: "contact-1",
      accountId: "account-1",
      name: "Alex Morgan",
      phone: "+1 555 0100",
      email: "alex@acme.example",
    },
    {
      id: "contact-2",
      accountId: "account-1",
      name: "Zoe Adams",
      phone: "+1 555 0101",
      email: "zoe@acme.example",
    },
  ],
  assets: [
    {
      id: "asset-1",
      accountId: "account-1",
      name: "Test Machine",
      serialNumber: "SN-10001",
      modelNumber: "MDL-X",
      serviceLocationId: "loc-1",
    },
  ],
  serviceLocations: [
    {
      id: "loc-1",
      accountId: "account-1",
      name: "Main Building",
      serviceLocId: "R1",
      statecode: 0,
    }
  ],
};

const cases: Case[] = [
  {
    id: "CASE-10001",
    title: "Machine will not start",
    accountId: "account-1",
    contactId: "contact-1",
    assetId: "asset-1",
    priority: "HIGH",
    status: "In Progress",
    slaSecondsRemaining: 3600,
    description: "Customer reports the machine will not start.",
    category: "Hardware",
    owner: "agent@example.com",
    assignedTo: "agent@example.com",
    nextActionBy: "2026-09-16T12:00",
    createdAt: "2026-09-16T08:00:00.000Z",
    modifiedAt: "2026-09-16T08:00:00.000Z",
    aiSummary: "",
    customer: "Acme Manufacturing",
    contact: "Alex Morgan",
    phone: "+1 555 0100",
    asset: "Test Machine",
    serialNumber: "SN-10001",
  },
];

describe("AccountsReport", () => {
  it("places New Contact and New Asset beside the account name, not inside the collapsed sections", () => {
    render(<AccountsReport crm={crm} cases={cases} initialAccountId="account-1" onSelectCase={vi.fn()} onClose={vi.fn()} />);

    const header = screen.getByTestId("account-detail-header");
    const actions = screen.getByTestId("account-create-actions");
    expect(within(header).getByRole("heading", { name: "Acme Manufacturing" })).toBeInTheDocument();
    expect(actions).toContainElement(screen.getByTestId("button-create-account-contact"));
    expect(actions).toContainElement(screen.getByTestId("button-create-account-asset"));
    expect(header.lastElementChild).toBe(actions);
    expect(screen.getByTestId("button-toggle-contacts")).toHaveTextContent("Expand");
    expect(screen.getByTestId("button-toggle-assets")).toHaveTextContent("Expand");
  });

  it("opens a requested account immediately when arriving from a case", () => {
    render(
      <AccountsReport
        crm={crm}
        cases={cases}
        initialAccountId="account-1"
        onSelectCase={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getAllByText("Acme Manufacturing")).toHaveLength(2);
    expect(screen.queryByText("ID: account-1")).not.toBeInTheDocument();
  });

  it("filters the account list by name", () => {
    render(<AccountsReport crm={crm} cases={cases} onSelectCase={vi.fn()} onClose={vi.fn()} />);

    fireEvent.change(screen.getByTestId("input-search-accounts"), {
      target: { value: "Beacon" },
    });

    expect(screen.getByTestId("button-account-account-2")).toBeInTheDocument();
    expect(screen.queryByTestId("button-account-account-1")).not.toBeInTheDocument();
  });

  it.each([
    ["US account number", "400307"],
    ["UK account number", "abbo02"],
  ])("finds an account by %s", (_source, query) => {
    render(<AccountsReport crm={crm} cases={cases} onSelectCase={vi.fn()} onClose={vi.fn()} />);

    fireEvent.change(screen.getByTestId("input-search-accounts"), {
      target: { value: query },
    });

    const account = screen.getByTestId("button-account-account-1");
    expect(account).toHaveTextContent("Account Number (US): 400307");
    expect(account).toHaveTextContent("Account Number (UK): ABBO02");
    expect(screen.queryByTestId("button-account-account-2")).not.toBeInTheDocument();
  });

  it.each([
    ["contact name", "Alex Morgan"],
    ["full contact email", "alex@acme.example"],
    ["partial contact email without matching case", "ZOE@ACME"],
    ["asset name", "Test Machine"],
    ["serial number", "SN-10001"],
  ])("finds the parent account by %s", (_source, query) => {
    render(<AccountsReport crm={crm} cases={cases} onSelectCase={vi.fn()} onClose={vi.fn()} />);

    fireEvent.change(screen.getByTestId("input-search-accounts"), {
      target: { value: query },
    });

    expect(screen.getByTestId("button-account-account-1")).toBeInTheDocument();
    expect(screen.queryByTestId("button-account-account-2")).not.toBeInTheDocument();
  });

  it("drills into an account and its linked contact", () => {
    render(<AccountsReport crm={crm} cases={cases} onSelectCase={vi.fn()} onClose={vi.fn()} />);

    fireEvent.click(screen.getByTestId("button-account-account-1"));

    expect(screen.getAllByText("Acme Manufacturing")).toHaveLength(2);
    fireEvent.click(screen.getByTestId("button-toggle-contacts"));
    fireEvent.click(screen.getByTestId("button-toggle-cases"));
    expect(screen.getAllByTestId(/button-contact-/).map((contact) => contact.textContent)).toEqual([
      expect.stringContaining("Zoe Adams"),
      expect.stringContaining("Alex Morgan"),
    ]);
    expect(screen.getByTestId("link-case-CASE-10001")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("button-contact-contact-1"));

    expect(screen.getByTestId("link-email-contact-contact-1")).toHaveAttribute(
      "href",
      "mailto:alex@acme.example",
    );
    expect(screen.getByTestId("link-phone-contact-contact-1")).toHaveAttribute(
      "href",
      "tel:+1 555 0100",
    );
  });

  it("preserves filters and selection while the lookup is temporarily hidden for a full case", () => {
    const report = (
      <AccountsReport crm={crm} cases={cases} onSelectCase={vi.fn()} onClose={vi.fn()} />
    );
    const { rerender } = render(
      <div className="contents" aria-hidden={false}>{report}</div>,
    );

    fireEvent.change(screen.getByTestId("input-search-accounts"), {
      target: { value: "Acme" },
    });
    fireEvent.click(screen.getByTestId("button-account-account-1"));
    expect(screen.getByTestId("input-search-accounts")).toHaveValue("Acme");
    expect(screen.getAllByText("Acme Manufacturing")).toHaveLength(2);

    rerender(<div className="hidden" aria-hidden>{report}</div>);
    rerender(<div className="contents" aria-hidden={false}>{report}</div>);

    expect(screen.getByTestId("input-search-accounts")).toHaveValue("Acme");
    expect(screen.getAllByText("Acme Manufacturing")).toHaveLength(2);
    expect(screen.getByTitle("Back to Accounts")).toBeInTheDocument();
  });

  it("previews a linked case in the right pane before opening the full case", () => {
    const onSelectCase = vi.fn();
    const onClose = vi.fn();
    render(<AccountsReport crm={crm} cases={cases} onSelectCase={onSelectCase} onClose={onClose} />);

    fireEvent.click(screen.getByTestId("button-account-account-1"));
    fireEvent.click(screen.getByTestId("button-toggle-cases"));
    fireEvent.click(screen.getByTestId("link-case-CASE-10001"));

    const preview = screen.getByTestId("case-preview");
    expect(within(preview).getByText("CASE-10001")).toBeInTheDocument();
    expect(within(preview).getByText("Machine will not start")).toBeInTheDocument();
    expect(within(preview).getByText("Customer reports the machine will not start.")).toBeInTheDocument();
    expect(within(preview).getByRole("button", { name: "Back to Account details" })).toBeInTheDocument();
    expect(onSelectCase).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(within(preview).getByTestId("button-open-full-case"));
    expect(onSelectCase).toHaveBeenCalledWith("CASE-10001");
    expect(onClose).not.toHaveBeenCalled();
  });

  it.each([
    ["Contact", "button-toggle-contacts", "button-contact-contact-1", "link-email-contact-contact-1"],
    ["Asset", "button-toggle-assets", "button-asset-asset-1", "text-asset-name-asset-1"],
  ])("returns to the same %s details from a related-case preview", (kind, section, record, detail) => {
    render(<AccountsReport crm={crm} cases={cases} onSelectCase={vi.fn()} onClose={vi.fn()} />);
    fireEvent.click(screen.getByTestId("button-account-account-1"));
    fireEvent.click(screen.getByTestId(section));
    fireEvent.click(screen.getByTestId(record));

    expect(screen.getByTestId(detail)).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("link-case-CASE-10001"));
    const back = within(screen.getByTestId("case-preview")).getByRole("button", { name: `Back to ${kind} details` });
    expect(back).not.toHaveClass("lg:hidden");
    fireEvent.click(back);

    expect(screen.queryByTestId("case-preview")).not.toBeInTheDocument();
    expect(screen.getByTestId(detail)).toBeInTheDocument();
  });

  it.each([
    ["Contact", "button-toggle-contacts", "button-contact-contact-1", "link-email-contact-contact-1"],
    ["Asset", "button-toggle-assets", "button-asset-asset-1", "text-asset-name-asset-1"],
  ])("returns to the same %s details after opening the full case", (_kind, section, record, detail) => {
    const onSelectCase = vi.fn();
    const report = <AccountsReport crm={crm} cases={cases} onSelectCase={onSelectCase} onClose={vi.fn()} />;
    const { rerender } = render(<div className="contents">{report}</div>);
    fireEvent.click(screen.getByTestId("button-account-account-1"));
    fireEvent.click(screen.getByTestId(section));
    fireEvent.click(screen.getByTestId(record));
    fireEvent.click(screen.getByTestId("link-case-CASE-10001"));
    fireEvent.click(screen.getByTestId("button-open-full-case"));
    expect(onSelectCase).toHaveBeenCalledWith("CASE-10001");

    rerender(<div className="hidden" aria-hidden>{report}</div>);
    rerender(<div className="contents">{report}</div>);
    expect(screen.queryByTestId("case-preview")).not.toBeInTheDocument();
    expect(screen.getByTestId(detail)).toBeInTheDocument();
  });

  it("starts all account sections collapsed and toggles them independently", () => {
    render(<AccountsReport crm={crm} cases={cases} onSelectCase={vi.fn()} onClose={vi.fn()} />);

    fireEvent.click(screen.getByTestId("button-account-account-1"));

    const contactsToggle = screen.getByTestId("button-toggle-contacts");
    const casesToggle = screen.getByTestId("button-toggle-cases");
    const assetsToggle = screen.getByTestId("button-toggle-assets");
    const locationsToggle = screen.getByTestId("button-toggle-locations");
    expect(contactsToggle).toHaveAttribute("aria-expanded", "false");
    expect(casesToggle).toHaveAttribute("aria-expanded", "false");
    expect(assetsToggle).toHaveAttribute("aria-expanded", "false");
    expect(locationsToggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTestId("button-contact-contact-1")).not.toBeInTheDocument();
    expect(screen.queryByTestId("link-case-CASE-10001")).not.toBeInTheDocument();
    expect(screen.queryByTestId("button-asset-asset-1")).not.toBeInTheDocument();

    fireEvent.click(contactsToggle);
    expect(contactsToggle).toHaveAttribute("aria-expanded", "true");
    expect(casesToggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByTestId("button-contact-contact-1")).toBeInTheDocument();

    fireEvent.click(contactsToggle);
    expect(contactsToggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTestId("button-contact-contact-1")).not.toBeInTheDocument();
  });

  it("collapses every section when a different account is selected", () => {
    render(<AccountsReport crm={crm} cases={cases} onSelectCase={vi.fn()} onClose={vi.fn()} />);

    fireEvent.click(screen.getByTestId("button-account-account-1"));
    fireEvent.click(screen.getByTestId("button-toggle-contacts"));
    expect(screen.getByTestId("button-toggle-contacts")).toHaveAttribute("aria-expanded", "true");

    fireEvent.click(screen.getByTestId("button-account-account-2"));

    expect(screen.getByTestId("button-toggle-contacts")).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByTestId("button-toggle-cases")).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByTestId("button-toggle-assets")).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByTestId("button-toggle-locations")).toHaveAttribute("aria-expanded", "false");
  });

  it("drills into an account and its linked asset", () => {
    render(<AccountsReport crm={crm} cases={cases} onSelectCase={vi.fn()} onClose={vi.fn()} />);

    fireEvent.click(screen.getByTestId("button-account-account-1"));

    expect(screen.getAllByText("Acme Manufacturing")).toHaveLength(2);
    fireEvent.click(screen.getByTestId("button-toggle-assets"));

    expect(screen.getAllByTestId(/button-asset-/).map((asset) => asset.textContent)).toEqual([
      expect.stringContaining("Test Machine"),
    ]);

    fireEvent.click(screen.getByTestId("button-asset-asset-1"));

    expect(screen.getByText("Asset Name")).toBeInTheDocument();
    expect(screen.getByText("Model Number")).toBeInTheDocument();
    expect(screen.getByText("Service Location ID")).toBeInTheDocument();
    expect(screen.getByTestId("text-asset-name-asset-1")).toHaveTextContent("Test Machine");
    expect(screen.getByTestId("text-asset-sn-asset-1")).toHaveTextContent("SN-10001");
    expect(screen.getByTestId("text-asset-model-asset-1")).toHaveTextContent("MDL-X");
    expect(screen.getByTestId("text-asset-location-asset-1")).toHaveTextContent("R1");
  });

  it("shows N/A instead of a technical location ID when asset details are unresolved", () => {
    const unresolvedCrm: CrmData = {
      ...crm,
      assets: [{
        ...crm.assets[0],
        modelNumber: undefined,
        serviceLocationId: "unresolved-location-uuid",
      }],
      serviceLocations: [],
    };
    render(<AccountsReport crm={unresolvedCrm} cases={cases} onSelectCase={vi.fn()} onClose={vi.fn()} />);

    fireEvent.click(screen.getByTestId("button-account-account-1"));
    fireEvent.click(screen.getByTestId("button-toggle-assets"));
    fireEvent.click(screen.getByTestId("button-asset-asset-1"));

    expect(screen.getByTestId("text-asset-model-asset-1")).toHaveTextContent("N/A");
    expect(screen.getByTestId("text-asset-location-asset-1")).toHaveTextContent("N/A");
    expect(screen.queryByText("unresolved-location-uuid")).not.toBeInTheDocument();
  });

  it("returns to Home from the close control", () => {
    const onClose = vi.fn();
    render(<AccountsReport crm={crm} cases={cases} onSelectCase={vi.fn()} onClose={onClose} />);

    fireEvent.click(screen.getByTestId("button-close-report"));

    expect(onClose).toHaveBeenCalledOnce();
  });

  it("shows an explicit return-to-case action when opened from a case", () => {
    const onClose = vi.fn();
    render(
      <AccountsReport
        crm={crm}
        cases={cases}
        returnToCaseId="CASE-10001"
        onSelectCase={vi.fn()}
        onClose={onClose}
      />,
    );

    expect(screen.getByTestId("button-return-to-case")).toHaveTextContent("Return to Case CASE-10001");
    expect(screen.queryByTestId("button-close-report")).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId("button-return-to-case"));
    expect(onClose).toHaveBeenCalledOnce();
  });
});