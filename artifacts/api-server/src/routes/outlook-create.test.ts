import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  read: vi.fn(), admit: vi.fn(), create: vi.fn(), resolve: vi.fn(), archive: vi.fn(),
  client: { query: vi.fn() },
}));
vi.mock("../lib/outlook-companion.js", async original => ({
  ...await original<typeof import("../lib/outlook-companion.js")>(),
  readOutlookMessage: h.read,
  saveSelectedOutlookMessage: h.admit,
  resolveOutlookCaseLink: h.resolve,
  archiveSelectedOutlookMessage: h.archive,
  withOutlookMessageLock: async (_mailbox: string, _id: string, action: (client: typeof h.client) => Promise<unknown>) => action(h.client),
}));
vi.mock("../lib/case-store.js", () => ({ createCaseWithRecords: h.create, getCase: vi.fn() }));
vi.mock("../lib/email-case-intake.js", () => ({ analyzeInboundEmail: vi.fn() }));
vi.mock("../lib/next-step.js", () => ({ suggestNextStep: vi.fn() }));
vi.mock("../lib/outlook-compose-subject.js", () => ({ checkComposeSubject: vi.fn(), ComposeSubjectError: class extends Error {} }));
import { outlookRouter } from "./outlook.js";

const actor = { id: "creator-id", email: "bbushey@tiniusolsen.com", firstName: null, lastName: null, profileImageUrl: null };
const reference = { messageId: "selected-message", mode: "support" };
const review = { accountId: "account-1", title: "Reviewed case", owner: "jcosta@tiniusolsen.com", assignedTo: "scamp@tiniusolsen.com" };
const app = express();
app.use(express.json());
app.use((req, _res, next) => {
  req.user = actor;
  req.log = { warn: vi.fn() } as any;
  next();
});
app.use(outlookRouter);

beforeEach(() => {
  vi.clearAllMocks();
  h.resolve.mockResolvedValue(null);
  h.read.mockResolvedValue({ mailbox: { mailboxEmail: "support@example.invalid" }, message: { id: "immutable-id" }, inbound: { id: "source-key" } });
  h.create.mockImplementation(async input => ({ case: { ...input, id: "CASE-10001" }, contact: null, asset: null }));
});

describe("reviewed Outlook case ownership", () => {
  it.each(["scamp@tiniusolsen.com", "Customer Contact", "Unassigned"])("keeps selected owner distinct from creator and next-action person %s", async assignedTo => {
    const response = await request(app).post("/outlook/message/create").send({ reference, review: { ...review, assignedTo, actor: "spoofed" } }).expect(201);
    expect(h.create).toHaveBeenCalledWith(expect.objectContaining({
      owner: review.owner, assignedTo, sourceEmailKey: "source-key",
    }), h.client);
    expect(response.body).toMatchObject({ owner: review.owner, assignedTo });
    expect(h.admit).toHaveBeenCalledWith(actor, expect.objectContaining({ inbound: { id: "source-key" } }), "CASE-10001", h.client);
    expect(h.create.mock.calls[0][0]).not.toHaveProperty("actor");
  });

  it("defaults an omitted owner to the approved authenticated agent", async () => {
    const { owner: _owner, ...withoutOwner } = review;
    const response = await request(app).post("/outlook/message/create").send({ reference, review: withoutOwner }).expect(201);
    expect(response.body).toMatchObject({ owner: actor.email, assignedTo: review.assignedTo });
  });

  it("preserves the shared form's explicit Unassigned default", async () => {
    const response = await request(app).post("/outlook/message/create").send({ reference, review: { ...review, owner: "Unassigned" } }).expect(201);
    expect(response.body.owner).toBe("Unassigned");
  });

  it("normalizes an approved owner without changing next-action responsibility", async () => {
    const response = await request(app).post("/outlook/message/create").send({ reference, review: { ...review, owner: " JCOSTA@TINIUSOLSEN.COM " } }).expect(201);
    expect(response.body).toMatchObject({ owner: review.owner, assignedTo: review.assignedTo });
  });

  it.each(["outsider@example.invalid", "btait@tiniusolsen.com", "Customer", "Waiting on Customer", "", "creator-id"])("rejects unsupported owner %j before any side effects", async owner => {
    await request(app).post("/outlook/message/create").send({ reference, review: { ...review, owner } }).expect(400);
    expect(h.read).not.toHaveBeenCalled();
    expect(h.create).not.toHaveBeenCalled();
    expect(h.admit).not.toHaveBeenCalled();
  });
});
