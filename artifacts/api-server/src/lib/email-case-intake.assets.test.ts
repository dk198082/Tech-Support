import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { activateLiveProvider, resetCrmProvider, type CrmProvider } from "./crm-store.js";
import { analyzeInboundEmail } from "./email-case-intake.js";
import { getD365CrmPool } from "./d365crm-db.js";
import { insertCase } from "./crm-d365db-cases.js";

vi.mock("./d365crm-db.js", () => ({
  getD365CrmPool: vi.fn(() => null),
  searchAccounts: vi.fn(async () => [{ accountid: "account-a", name: "Email account" }]),
  getContactsByAccount: vi.fn(async () => []),
}));
vi.mock("./ai-summarizer.js", () => ({ summariseEmail: vi.fn(async () => ({ prose: null, entities: null })) }));
vi.mock("./crm-d365db-cases.js", () => ({ insertCase: vi.fn(), insertCaseLog: vi.fn(), insertCaseWithRecords: vi.fn() }));
vi.mock("./email-attach-store.js", () => ({ upsertAttachment: vi.fn() }));
vi.mock("./case-email-attachment-store.js", () => ({ archiveGraphEmailAttachments: vi.fn(), ensureEmailAttachmentRecord: vi.fn() }));

const asset = (serial: string, id = "asset-b") => ({ id, accountId: "account-b", name: "Machine", serialNumber: serial });
function useAssets(assets: ReturnType<typeof asset>[], withContact = false) {
  activateLiveProvider({
    source: "live", importedAt: null,
    listAssets: () => assets,
    listAccounts: () => [{ id: "account-a", name: "Email account" }, { id: "account-b", name: "Asset account" }],
    listContacts: () => [
      { id: "contact-a", accountId: "account-a", name: "Sender", email: "sender@example.com" },
      ...(withContact ? [{ id: "contact-b", accountId: "account-b", name: "Asset Contact", email: "sender@example.com" }] : []),
    ],
    listServiceLocations: () => [],
  } as unknown as CrmProvider);
}
const message = (text: string) => ({
  id: "email-for-review", subject: "Machine issue", body: `<p>${text}</p>`,
  from: "Sender", fromEmail: "sender@example.com", receivedAt: "2026-10-15T10:00:00Z",
  hasAttachments: false, attachments: [],
});

beforeEach(() => { vi.clearAllMocks(); resetCrmProvider(); vi.mocked(getD365CrmPool).mockReturnValue(null); });
afterEach(() => resetCrmProvider());

describe("asset-first email case review", () => {
  it.each(["ST-AF-00527GB", "ST-AFR-03426GB", "332340", "232675-4"])("uses the effective asset owner for %s even with a contact on another account", async serial => {
    useAssets([asset(serial)]);
    const result = await analyzeInboundEmail(message(`Our machine ${serial} has stopped.`));
    expect(result).toMatchObject({ assetId: "asset-b", accountId: "account-b", contactId: null, assetSerialNumber: serial });
    expect(insertCase).not.toHaveBeenCalled();
  });
  it("uses a sender contact only within the asset's current account", async () => {
    useAssets([asset("332340")], true);
    expect(await analyzeInboundEmail(message("332340"))).toMatchObject({ accountId: "account-b", contactId: "contact-b" });
  });
  it("keeps the asset account but does not select its unrelated first contact", async () => {
    useAssets([asset("332340")], true);
    expect(await analyzeInboundEmail({ ...message("332340"), from: "Other Person", fromEmail: "other@example.com" }))
      .toMatchObject({ accountId: "account-b", assetId: "asset-b", contactId: null,
        suggestedContact: { name: "Other Person", email: "other@example.com", phone: null } });
  });
  it("checks all candidates rather than stopping at an unrecognized serial", async () => {
    useAssets([asset("232675-4")]);
    expect(await analyzeInboundEmail(message("Serial: 999999\nThe machine is 232675-4."))).toMatchObject({ assetId: "asset-b", assetSerialNumber: "232675-4" });
  });
  it("does not choose an arbitrary asset when several machines match", async () => {
    useAssets([asset("332340"), asset("232675-4", "asset-c")]);
    expect(await analyzeInboundEmail(message("332340 and 232675-4"))).toMatchObject({ assetId: null, accountId: "account-a" });
  });
  it("does not choose an arbitrary asset when a serial is duplicated", async () => {
    useAssets([asset("332340"), asset("332340", "asset-c")]);
    expect(await analyzeInboundEmail(message("332340"))).toMatchObject({ assetId: null });
  });
  it("retains an unmatched serial for agent review without switching customers", async () => {
    useAssets([]);
    expect(await analyzeInboundEmail(message("Machine 332340"))).toMatchObject({ assetId: null, accountId: "account-a", assetSerialNumber: "332340" });
  });
  it("keeps native database fallback asset ownership when the asset has no contacts", async () => {
    const query = vi.fn(async (sql: string) => ({ rows: sql.includes("crm.customerasset")
      ? [{ customerassetid: "native-asset", accountid: "account-b", cf_serialnumber: "332340" }]
      : [{ accountid: "account-b", name: "Asset account" }] }));
    vi.mocked(getD365CrmPool).mockReturnValue({ connect: async () => ({ query, release: vi.fn() }) } as unknown as ReturnType<typeof getD365CrmPool>);
    expect(await analyzeInboundEmail(message("332340"))).toMatchObject({ assetId: "native-asset", accountId: "account-b", contactId: null });
    expect(query.mock.calls.some(([sql]) => sql.includes("crm.contact"))).toBe(false);
  });
});
