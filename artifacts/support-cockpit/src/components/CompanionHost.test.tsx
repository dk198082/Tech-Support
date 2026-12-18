import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, cleanup, act } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { AuthUser } from "@workspace/api-client-react";

vi.mock("./NewCaseModal", () => ({ NewCaseModal: vi.fn(({ crm }: { crm: { accounts: unknown[] } }) => <div>Creation lookup accounts: {crm.accounts.length}</div>) }));
vi.mock("./KbSearchPanel", () => ({ KbSearchPanel: vi.fn(() => <div>Knowledge tool loaded</div>) }));
vi.mock("./ResolutionPanel", () => ({ ResolutionPanel: ({ caseData }: { caseData: { customer: string } }) => <div>Resolution tool loaded: {caseData.customer}</div> }));
import { CompanionHost } from "./CompanionHost";
import { NewCaseModal } from "./NewCaseModal";
import { KbSearchPanel } from "./KbSearchPanel";
import type { KBEntry } from "../lib/types";

const user = { id: "agent-1", email: "agent@example.invalid" } as AuthUser;
const fullLists = ["/api/crm/accounts", "/api/crm/contacts", "/api/crm/assets", "/api/crm/servicelocations"];
const fetchMock = vi.fn();
let client: QueryClient;
beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  vi.stubGlobal("fetch", fetchMock);
  Object.assign(window, { Office: { onReady: (done: () => void) => done(), context: { ui: { messageParent: vi.fn() } } } });
  fetchMock.mockImplementation(async (url: string) => {
    const data: Record<string, unknown> = {
      "/api/cases/CASE-1": { id: "CASE-1", accountId: "opaque-account", contactId: null, assetId: null, title: "Case title", status: "In Progress" },
      "/api/cases/CASE-1/customer-context": {
        caseId: "CASE-1",
        account: { id: "opaque-account", name: "Selected customer", status: "found" },
        contact: { id: null, name: null, status: "unlinked" },
        asset: { id: null, name: null, status: "unlinked" },
      },
      "/api/cases/CASE-1/resolution-draft": null,
      "/api/outlook/message/analyze": { title: "Reviewed title", accountId: "opaque-account" },
      "/api/crm/lookup?kind=account&q=&recordId=opaque-account": {
        accounts: [{ id: "opaque-account", name: "Selected customer" }], contacts: [], assets: [], serviceLocations: [], truncated: false,
      },
    };
    if (!(url in data)) throw new Error(`Unexpected request ${url}`);
    return new Response(JSON.stringify(data[url]), { status: 200, headers: { "Content-Type": "application/json" } });
  });
});
afterEach(() => { cleanup(); client.clear(); fetchMock.mockReset(); vi.clearAllMocks(); vi.unstubAllGlobals(); delete (window as unknown as { Office?: unknown }).Office; });
function open(kind: string) {
  history.replaceState({}, "", `/companion/${kind}?caseId=CASE-1&messageId=selected`);
  render(<QueryClientProvider client={client}><CompanionHost user={user} /></QueryClientProvider>);
}
describe("Outlook case tool query boundaries", () => {
  it.each(["kb", "resolve"])("opens %s using the selected case without any full CRM collection", async (kind) => {
    open(kind);
    await screen.findByText(kind === "kb" ? "Knowledge tool loaded" : "Resolution tool loaded: Selected customer");
    const paths = fetchMock.mock.calls.map(([url]) => url);
    expect(paths).toContain("/api/cases/CASE-1/customer-context");
    for (const path of fullLists) expect(paths).not.toContain(path);
  });
  it("resolves only analyzed records before opening reviewed creation", async () => {
    open("create");
    await screen.findByText("Creation lookup accounts: 1");
    const paths = fetchMock.mock.calls.map(([url]) => url);
    for (const path of fullLists) expect(paths).not.toContain(path);
    expect(paths).toContain("/api/crm/lookup?kind=account&q=&recordId=opaque-account");
    expect(vi.mocked(NewCaseModal).mock.calls.at(-1)![0].crm.remote).toBe(true);
    expect(paths).not.toContain("/api/cases/CASE-1/customer-context");
  });
  it("does not download customer data for authentication", async () => {
    open("auth");
    await waitFor(() => expect(screen.getByText("Connect your TechDesk account")).toBeInTheDocument());
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("stops loading on a lookup failure and retries without creating a case", async () => {
    const normalFetch = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url: string) => url.startsWith("/api/crm/lookup")
      ? new Response(null, { status: 503 })
      : normalFetch(url));
    open("create");
    await screen.findByRole("button", { name: "Retry loading" });
    expect(screen.queryByText("Loading email analysis and customer records…")).toBeNull();
    expect(screen.queryByText("Creation lookup accounts: 1")).toBeNull();
    fetchMock.mockImplementation(normalFetch);
    act(() => screen.getByRole("button", { name: "Retry loading" }).click());
    await screen.findByText("Creation lookup accounts: 1");
    expect(fetchMock.mock.calls.map(([url]) => url)).not.toContain("/api/outlook/message/create");
  });
});

describe("Live browser case tools", () => {
  function openBrowser(kind: string) {
    delete (window as unknown as { Office?: unknown }).Office;
    const opener = { postMessage: vi.fn() };
    vi.stubGlobal("opener", opener);
    history.replaceState({}, "", `/companion/${kind}?host=browser&binding=${"a".repeat(43)}${kind === "create" ? "" : "&caseId=CASE-1"}`);
    render(<QueryClientProvider client={client}><CompanionHost user={user} /></QueryClientProvider>);
    return opener;
  }
  it.each(["kb", "resolve", "create"])("opens %s without Office.js or synthetic email context", async kind => {
    openBrowser(kind);
    await screen.findByText(kind === "kb" ? "Knowledge tool loaded" : kind === "resolve" ? "Resolution tool loaded: Selected customer" : "Creation lookup accounts: 0");
    expect(document.querySelector('script[src*="appsforoffice"]')).toBeNull();
    expect(fetchMock.mock.calls.map(([url]) => url)).not.toContain("/api/outlook/message/analyze");
    if (kind === "create") {
      const props = vi.mocked(NewCaseModal).mock.calls.at(-1)![0];
      expect(props.submitCase).toBeUndefined();
      expect(props.initialValues).toBeUndefined();
      expect(props.crm.remote).toBe(true);
      for (const path of fullLists) expect(fetchMock.mock.calls.map(([url]) => url)).not.toContain(path);
    }
  });
  it("returns reviewed KB text to the originating case and exact parent origin", async () => {
    const opener = openBrowser("kb");
    await screen.findByText("Knowledge tool loaded");
    history.replaceState({}, "", "/companion/kb?caseId=OTHER-CASE");
    act(() => vi.mocked(KbSearchPanel).mock.calls.at(-1)![0].onUseSolution?.({
      id: "kb-1", caseTitle: "Review calibration", summary: "Check calibration", steps: [],
    } as unknown as KBEntry));
    expect(opener.postMessage).toHaveBeenCalledWith(
      JSON.stringify({ type: "insert-text", binding: "a".repeat(43), caseId: "CASE-1", text: "Review calibration\n\nCheck calibration" }),
      location.origin,
    );
  });
});
