import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { NewCaseModal } from "./NewCaseModal";
import type { CrmData } from "../lib/crm";
import { CASE_RESPONSIBILITY_PEOPLE } from "../lib/caseResponsibilityPeople";

const mocks = vi.hoisted(() => ({
  mutate: vi.fn(),
}));

vi.mock("@workspace/api-client-react", () => ({
  getGetCaseSuggestionsQueryKey: () => ["case-suggestions"],
  getListCrmAssetsQueryKey: () => ["crm-assets"],
  getListCrmContactsQueryKey: () => ["crm-contacts"],
  getListDirectoryUsersQueryKey: () => ["directory"],
  useGetCaseSuggestions: () => ({ data: [], isLoading: false }),
  useListDirectoryUsers: () => ({
    data: [
      { id: "1", displayName: "Bobby Tait", email: "btait@tiniusolsen.com" },
      { id: "2", displayName: "Michael Millane", email: "michaelmillane@tiniusolsen.com" },
      { id: "3", displayName: "Brian Bushey", email: "bbushey@tiniusolsen.com" },
      { id: "4", displayName: "Sanjay Pathak", email: "spathak@tiniusolsen.com" },
    ],
    isLoading: false,
    isError: false,
  }),
  useCreateCase: () => ({ mutate: mocks.mutate, isPending: false }),
  useCreateTechDeskAsset: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useCreateTechDeskContact: () => ({ mutate: vi.fn(), isPending: false }),
  useDraftCaseSummary: () => ({ mutate: vi.fn(), isPending: false }),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

const crm: CrmData = {
  accounts: [{ id: "account-1", name: "Example Customer" }],
  contacts: [],
  assets: [],
  serviceLocations: [],
};

function renderModal(ui: React.ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

describe("NewCaseModal responsibility fields", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("copies Assigned to User into Next Action By until it is manually overridden", () => {
    renderModal(
      <NewCaseModal
        crm={crm}
        agentName="Brian Bushey"
        agentIdentity="bbushey@tiniusolsen.com"
        initialAccount={crm.accounts[0]}
        onClose={vi.fn()}
        onCreated={vi.fn()}
      />,
    );

    const assigned = screen.getByTestId("new-case-assigned-user");
    const nextAction = screen.getByTestId("new-case-next-action-user");
    expect(assigned).toHaveValue("bbushey@tiniusolsen.com");
    expect(nextAction).toHaveValue("bbushey@tiniusolsen.com");

    fireEvent.change(assigned, { target: { value: "jcosta@tiniusolsen.com" } });
    expect(nextAction).toHaveValue("jcosta@tiniusolsen.com");
    expect(screen.getByText("Follows Assigned to User")).toBeInTheDocument();

    fireEvent.change(nextAction, { target: { value: "scamp@tiniusolsen.com" } });
    expect(screen.getByText("Manually overridden")).toBeInTheDocument();

    fireEvent.change(assigned, { target: { value: "bmullen@tiniusolsen.com" } });
    expect(nextAction).toHaveValue("scamp@tiniusolsen.com");

    fireEvent.change(screen.getByPlaceholderText("Brief description of the issue"), {
      target: { value: "Test assignment behavior" },
    });
    fireEvent.submit(screen.getByPlaceholderText("Brief description of the issue").closest("form")!);

    expect(mocks.mutate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        owner: "bmullen@tiniusolsen.com",
        assignedTo: "scamp@tiniusolsen.com",
      }),
    });
  });

  it("offers exactly the approved nine internal people, without adding the current user", () => {
    renderModal(<NewCaseModal crm={crm} agentName="Bobby Tait" agentIdentity="btait@tiniusolsen.com" initialAccount={crm.accounts[0]} onClose={vi.fn()} onCreated={vi.fn()} />);
    const assigned = screen.getByTestId("new-case-assigned-user");
    const nextAction = screen.getByTestId("new-case-next-action-user");
    expect(assigned).toHaveValue("Unassigned");
    expect(within(assigned).getAllByRole("option")).toHaveLength(10);
    expect(Array.from(nextAction.querySelectorAll("optgroup")).map(group => group.label)).toEqual(["Customer", "Internal"]);
    for (const person of CASE_RESPONSIBILITY_PEOPLE) {
      expect(within(assigned).getByRole("option", { name: `${person.name} <${person.email}>` })).toHaveValue(person.value);
      expect(within(nextAction).getByRole("option", { name: `${person.name} <${person.email}>` })).toHaveValue(person.value);
    }
    expect(within(assigned).queryByRole("option", { name: /Bobby Tait|Michael Millane|Sanjay Pathak/ })).toBeNull();
  });

  it("submits the reviewed owner and separate next-action person through the Outlook callback", async () => {
    const submitCase = vi.fn().mockResolvedValue({ caseId: "CASE-10001", owner: "jcosta@tiniusolsen.com", assignedTo: "scamp@tiniusolsen.com" });
    renderModal(<NewCaseModal crm={crm} agentName="Brian Bushey" agentIdentity="bbushey@tiniusolsen.com" initialAccount={crm.accounts[0]} initialValues={{ title: "Outlook case" }} submitCase={submitCase} onClose={vi.fn()} onCreated={vi.fn()} />);
    fireEvent.change(screen.getByTestId("new-case-assigned-user"), { target: { value: "jcosta@tiniusolsen.com" } });
    fireEvent.change(screen.getByTestId("new-case-next-action-user"), { target: { value: "scamp@tiniusolsen.com" } });
    fireEvent.submit(screen.getByPlaceholderText("Brief description of the issue").closest("form")!);
    await waitFor(() => expect(submitCase).toHaveBeenCalledWith(expect.objectContaining({
      owner: "jcosta@tiniusolsen.com", assignedTo: "scamp@tiniusolsen.com",
    })));
    expect(mocks.mutate).not.toHaveBeenCalled();
  });

  it("allows an editable customer next-action person without changing the linked contact", () => {
    const contact = { id: "contact-1", name: "Customer Contact", accountId: "account-1", phone: "" };
    const contactCrm = { ...crm, contacts: [contact] };
    renderModal(<NewCaseModal crm={contactCrm} agentName="Brian Bushey" agentIdentity="bbushey@tiniusolsen.com" initialAccount={crm.accounts[0]} initialContact={contact} initialValues={{ title: "Customer action test" }} onClose={vi.fn()} onCreated={vi.fn()} />);
    fireEvent.change(screen.getByTestId("new-case-next-action-user"), { target: { value: "__customer__" } });
    expect(screen.getByLabelText("Customer contact name")).toHaveValue("Customer Contact");
    fireEvent.change(screen.getByLabelText("Customer contact name"), { target: { value: "  Updated Customer  " } });
    fireEvent.change(screen.getByTestId("new-case-assigned-user"), { target: { value: "jcosta@tiniusolsen.com" } });
    expect(screen.getByLabelText("Customer contact name")).toHaveValue("  Updated Customer  ");
    fireEvent.submit(screen.getByPlaceholderText("Brief description of the issue").closest("form")!);
    expect(mocks.mutate).toHaveBeenCalledWith({
      data: expect.objectContaining({ owner: "jcosta@tiniusolsen.com", assignedTo: "Updated Customer", contactId: "contact-1" }),
    });
    expect(contact.name).toBe("Customer Contact");
  });

  it("requires a nonblank customer name and can reset the next-action person to the assigned user", () => {
    renderModal(<NewCaseModal crm={crm} agentName="Brian Bushey" agentIdentity="bbushey@tiniusolsen.com" initialAccount={crm.accounts[0]} initialValues={{ title: "Customer action test" }} onClose={vi.fn()} onCreated={vi.fn()} />);
    const nextAction = screen.getByTestId("new-case-next-action-user");
    fireEvent.change(nextAction, { target: { value: "__customer__" } });
    fireEvent.submit(screen.getByPlaceholderText("Brief description of the issue").closest("form")!);
    expect(mocks.mutate).not.toHaveBeenCalled();
    expect(screen.getByText("Enter a customer contact name.")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Use assigned user"));
    expect(nextAction).toHaveValue("bbushey@tiniusolsen.com");
    expect(screen.queryByLabelText("Customer contact name")).toBeNull();
  });

  it("sets the initial Next Action Due from the selected First Response Target", async () => {
    vi.setSystemTime(new Date("2026-09-10T09:00:00"));
    const onCreated = vi.fn();
    renderModal(
      <NewCaseModal
        crm={crm}
        agentName="Bobby Tait"
        agentIdentity="btait@tiniusolsen.com"
        initialAccount={crm.accounts[0]}
        initialValues={{
          title: "Critical machine issue",
          priority: "CRITICAL",
          category: "Hardware",
          description: "Machine is stopped",
        }}
        submitCase={vi.fn().mockResolvedValue({
          caseId: "CASE-10001",
          title: "Critical machine issue",
          category: "Hardware",
          owner: "btait@tiniusolsen.com",
          assignedTo: "btait@tiniusolsen.com",
        })}
        onClose={vi.fn()}
        onCreated={onCreated}
      />,
    );

    fireEvent.submit(screen.getByPlaceholderText("Brief description of the issue").closest("form")!);

    await waitFor(() => expect(onCreated).toHaveBeenCalledWith(
      expect.objectContaining({
        priority: "CRITICAL",
        nextActionBy: "2026-09-10T13:00",
      }),
    ));
    vi.useRealTimers();
  });
});