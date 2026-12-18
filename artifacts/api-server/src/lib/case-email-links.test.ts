import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { matchCaseEmail, linkMailboxCaseEmails } from "./case-email-links.js";
import { __resetStoreForTests, getAttachRecords, upsertAttachment, getAttachedEmails, type EmailLinkAnchor } from "./email-attach-store.js";
import { isNewOutlookCustomerSend } from "./case-email-evidence.js";

const h = vi.hoisted(() => ({ activity: vi.fn(), assign: vi.fn(), customer: vi.fn() }));
vi.mock("./d365crm-db.js", () => ({ getD365CrmPool: () => null }));
vi.mock("./case-store.js", () => ({
  getCase: async (id: string) => id === "CASE-1069" ? { id } : null,
  recordCaseActivity: h.activity, assignOwnerAfterCustomerReply: h.assign,
  assignCustomerAfterOutlookSend: h.customer,
}));
vi.mock("./case-email-attachment-store.js", () => ({
  archiveGraphEmailAttachments: vi.fn(), listEmailAttachmentRecords: async () => [],
  isServerOwnedEmailMailbox: () => true,
}));
vi.mock("./graph-client.js", () => ({
  getGraphToken: async () => null, GRAPH_BASE: "https://graph.test/v1.0", readGraphCredentials: () => ({ ok: false, missing: [] }),
}));
const mailbox = { mailboxEmail: "support@example.com", graphOwner: "users/support%40example.com", accessToken: "fake-token" };
const parent = {
  id: "parent", from: "Support", fromEmail: mailbox.mailboxEmail, direction: "outbound" as const,
  subject: "[CASE-1069] Installation", body: "<p>Instructions</p>", timestamp: "2026-10-12T12:00:00Z", isRead: true,
  toRecipients: [{ address: "customer@example.com" }],
  conversationId: "conversation-1", smtpMessageId: "<parent@example.com>",
};
const anchors: EmailLinkAnchor[] = [{ caseId: "CASE-1069", mailboxEmail: mailbox.mailboxEmail, graphMessageId: "parent", snapshot: parent }];
const incoming = {
  id: "reply", subject: "Re: Updated installation details",
  from: { emailAddress: { address: "customer@example.com", name: "Customer" } },
  conversationId: "conversation-1", internetMessageId: "<reply@example.com>",
  internetMessageHeaders: [{ name: "In-Reply-To", value: "<parent@example.com>" }],
};

describe("Outlook send handoff eligibility", () => {
  const record = (overrides = {}) => ({
    caseId: "CASE-1069", graphMessageId: "outgoing", mailboxEmail: mailbox.mailboxEmail,
    attachedBy: "reconciliation", attachedAt: "2026-10-13T12:01:00Z",
    snapshot: { ...parent, id: "outgoing", sentAt: "2026-10-13T12:00:00Z", ...overrides },
  });
  it("accepts customer sends and forwards, including an external CC", () => {
    expect(isNewOutlookCustomerSend(record(), [])).toBe(true);
    expect(isNewOutlookCustomerSend(record({
      toRecipients: [{ address: "colleague@tiniusolsen.com" }],
      ccRecipients: [{ address: "dummy-customer@example.test" }],
    }), [])).toBe(true);
  });
  it.each([
    { direction: "inbound" },
    { sharedDeliveryState: "pending" },
    { sentAt: undefined },
    { sentAt: "invalid" },
    { sentAt: "2099-01-01T00:00:00Z" },
    { toRecipients: [] },
    { toRecipients: [{ address: "colleague@tiniusolsen.com" }, { address: "colleague@tiniusolsen.co.uk" }] },
  ])("ignores ineligible messages: %j", overrides => {
    expect(isNewOutlookCustomerSend(record(overrides), [])).toBe(false);
  });
  it("never lets a historical send replace a later received response", () => {
    const response = { ...record({ direction: "inbound", sentAt: "2026-10-13T13:00:00Z" }), id: "saved" };
    expect(isNewOutlookCustomerSend(record(), [response as Parameters<typeof isNewOutlookCustomerSend>[1][number]])).toBe(false);
  });
});

beforeEach(() => { __resetStoreForTests(); vi.clearAllMocks(); });
afterEach(() => vi.unstubAllGlobals());

describe("case reply matching", () => {
  it("never publishes an unsent draft as case correspondence", () => {
    expect(matchCaseEmail({ ...incoming, isDraft: true }, mailbox.mailboxEmail, anchors)).toBeNull();
  });
  it("links a native reply even when the subject has no case reference", () => {
    expect(matchCaseEmail({ ...incoming, internetMessageHeaders: [] }, mailbox.mailboxEmail, anchors)).toBe("CASE-1069");
  });
  it("uses SMTP reply headers across mailboxes when conversation IDs differ", () => {
    expect(matchCaseEmail({ ...incoming, conversationId: "different-mailbox-conversation" }, "agent@example.com", anchors)).toBe("CASE-1069");
  });
  it("recognizes a plain or duplicated subject only for a known participant", () => {
    const message = { ...incoming, conversationId: undefined, internetMessageHeaders: [], subject: "RE: [CASE-1069] Case - 1069 Installation" };
    expect(matchCaseEmail(message, mailbox.mailboxEmail, anchors)).toBe("CASE-1069");
    expect(matchCaseEmail({ ...message, from: { emailAddress: { address: "stranger@example.com" } } }, mailbox.mailboxEmail, anchors)).toBeNull();
  });
  it("does not treat another mailbox's conversation ID as authorization", () => {
    expect(matchCaseEmail({ ...incoming, internetMessageHeaders: [] }, "another@example.com", anchors)).toBeNull();
  });
  it("leaves conflicting case references or multiple matching cases unlinked", () => {
    expect(matchCaseEmail({ ...incoming, subject: "RE: [CASE-2048] Installation" }, mailbox.mailboxEmail, anchors)).toBeNull();
    expect(matchCaseEmail(incoming, mailbox.mailboxEmail, [...anchors, { ...anchors[0]!, caseId: "CASE-2048" }])).toBeNull();
  });
  it("keeps an explicit durable association even if its subject later changes", () => {
    expect(matchCaseEmail({ ...incoming, id: "parent", subject: "Different subject" }, mailbox.mailboxEmail, anchors)).toBe("CASE-1069");
  });
});

describe("durable reply admission", () => {
  it("rejects conflicts revealed only by full message metadata", async () => {
    for (const [caseId, id, conversationId] of [
      ["CASE-1069", "parent", "conversation-1"],
      ["CASE-2048", "hidden-conflict", "hydrated-conversation"],
    ]) await upsertAttachment({
      caseId, graphMessageId: id!, mailboxEmail: mailbox.mailboxEmail,
      attachedBy: "agent", attachedAt: "2026-10-12T12:00:00Z",
      snapshot: { ...parent, id: id!, conversationId } as typeof parent,
    });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      ...incoming, conversationId: "hydrated-conversation",
      receivedDateTime: "2026-10-12T13:00:00Z", body: { contentType: "HTML", content: "Reply" },
    }), { status: 200 })));
    expect(await linkMailboxCaseEmails([incoming], mailbox, "agent")).toEqual(new Map());
    expect(await getAttachRecords("CASE-1069")).toHaveLength(1);
    expect(h.activity).not.toHaveBeenCalled();
  });
  it("recovers an accepted sent draft under its original shared identity without recording another activity", async () => {
    const sharedId = "case-mail-11111111-1111-4111-8111-111111111111";
    const staged = { ...parent, id: sharedId, sharedCaseMessageId: sharedId, sharedDeliveryState: "pending", sourceGraphMessageId: "draft" };
    await upsertAttachment({
      caseId: "CASE-1069", graphMessageId: sharedId, mailboxEmail: mailbox.mailboxEmail,
      attachedBy: "agent", attachedAt: "2026-10-12T12:00:00Z",
      snapshot: staged,
    });
    const sent = { ...incoming, id: "draft", from: { emailAddress: { address: mailbox.mailboxEmail } }, isDraft: false };
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ...sent,
      body: { content: "<p>Accepted sent message</p>" }, sentDateTime: "2026-10-12T12:00:00Z",
    }), { status: 200 })));
    expect(await linkMailboxCaseEmails([sent], mailbox, "agent")).toEqual(new Map([["draft", "CASE-1069"]]));
    expect(await getAttachedEmails("CASE-1069")).toEqual([expect.objectContaining({ id: sharedId, body: "<p>Accepted sent message</p>" })]);
    expect(h.activity).not.toHaveBeenCalled();
  });
  it("archives the complete HTML chain, links both inboxes, and records activity only once", async () => {
    await upsertAttachment({
      caseId: "CASE-1069", graphMessageId: "parent", mailboxEmail: mailbox.mailboxEmail,
      attachedBy: "agent", attachedAt: "2026-10-12T12:00:00Z", snapshot: parent,
    });
    const html = "<p>Customer response</p><blockquote>All previous replies and forwards</blockquote>";
    const fetchMock = vi.fn(async (url: string) => new Response(JSON.stringify({
      ...incoming, id: url.includes("copy") ? "copy" : "reply",
      receivedDateTime: "2026-10-12T13:00:00Z", body: { contentType: "HTML", content: html },
    }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await linkMailboxCaseEmails([incoming], mailbox, "agent")).toEqual(new Map([["reply", "CASE-1069"]]));
    expect((await getAttachRecords("CASE-1069")).find(record => record.graphMessageId === "reply")?.snapshot?.body).toBe(html);
    expect(h.activity).toHaveBeenCalledTimes(1);
    expect(h.assign).toHaveBeenCalledWith("CASE-1069", "customer@example.com");
    await linkMailboxCaseEmails([incoming], mailbox, "agent");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const personal = { ...mailbox, mailboxEmail: "agent@example.com", graphOwner: "me" };
    expect(await linkMailboxCaseEmails([{ ...incoming, id: "copy", conversationId: "personal-conversation" }], personal, "agent"))
      .toEqual(new Map([["copy", "CASE-1069"]]));
    expect(h.activity).toHaveBeenCalledTimes(1);
    expect(h.assign).toHaveBeenCalledTimes(1);
    const history = await getAttachedEmails("CASE-1069");
    expect(history.filter(message => message.fromEmail === "customer@example.com")).toHaveLength(1);
    expect(history.find(message => message.fromEmail === "customer@example.com")?.body).toBe(html);
  });
  it("does not read or archive an unrelated personal email", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect(await linkMailboxCaseEmails([{ ...incoming, subject: "Unrelated", internetMessageHeaders: [], conversationId: "other" }], mailbox, "agent")).toEqual(new Map());
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
