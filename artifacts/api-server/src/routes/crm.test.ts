import { describe, it, expect, beforeEach, afterEach } from "vitest";
import request from "supertest";
import app from "../app";
import { activateLiveProvider, getCrmProvider, resetCrmProvider } from "../lib/crm-store";

describe("GET /api/crm/contacts", () => {
  beforeEach(() => {
    activateLiveProvider({
      source: "live",
      importedAt: null,
      listAccounts: () => [],
      listContacts: () => [{
        id: "contact-1",
        accountId: "account-1",
        name: "Alex Morgan",
        phone: "+1 (555) 010-0100",
        email: "alex@acme.example",
      }],
      listAssets: () => [{
        id: "asset-1",
        accountId: "account-1",
        name: "Model 5ST",
        serialNumber: "SN-12345",
        modelNumber: "5ST",
        serviceLocationId: "location-1",
      }],
      listServiceLocations: () => [],
      createContact: async (input) => ({
        id: "td-contact-1",
        accountId: input.accountId,
        name: input.name,
        phone: input.phone ?? "N/A",
        email: input.email,
      }),
      createAsset: async (input) => ({
        id: "td-asset-1",
        accountId: input.accountId,
        name: input.name,
        serialNumber: input.serialNumber,
      }),
    });
  });

  afterEach(() => {
    resetCrmProvider();
  });

  it("preserves an optional CRM email address in the response", async () => {
    const res = await request(app).get("/api/crm/contacts");

    expect(res.status).toBe(200);
    expect(res.body).toEqual([expect.objectContaining({
      id: "contact-1",
      email: "alex@acme.example",
    })]);
  });

  it("preserves asset model and service-location references in the response", async () => {
    const res = await request(app).get("/api/crm/assets");

    expect(res.status).toBe(200);
    expect(res.body).toEqual([expect.objectContaining({
      id: "asset-1",
      modelNumber: "5ST",
      serviceLocationId: "location-1",
    })]);
  });

  it("creates a TechDesk-owned contact for an existing CRM account", async () => {
    const res = await request(app)
      .post("/api/crm/contacts")
      .send({
        accountId: "account-1",
        name: "Jordan Lee",
        phone: "+1 555 010 0200",
        email: "jordan@example.com",
      });

    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      id: "td-contact-1",
      accountId: "account-1",
      name: "Jordan Lee",
      phone: "+1 555 010 0200",
      email: "jordan@example.com",
    });
  });

  it("rejects a contact without a name", async () => {
    const res = await request(app)
      .post("/api/crm/contacts")
      .send({ accountId: "account-1", name: "" });

    expect(res.status).toBe(400);
  });

  it("creates a TechDesk-owned asset for an existing CRM account", async () => {
    const res = await request(app)
      .post("/api/crm/assets")
      .send({
        accountId: "account-1",
        name: "Model 5ST",
        serialNumber: "SN-12345",
      });

    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      id: "td-asset-1",
      accountId: "account-1",
      name: "Model 5ST",
      serialNumber: "SN-12345",
    });
  });

  it("rejects an asset without a serial number", async () => {
    const res = await request(app)
      .post("/api/crm/assets")
      .send({ accountId: "account-1", name: "Model 5ST", serialNumber: "" });

    expect(res.status).toBe(400);
  });
});

// ---------------------------------------------------------------------------
// GET /api/crm/source — structured 200 when the live provider list calls throw
// ---------------------------------------------------------------------------

describe("GET /api/crm/source — structured response when provider list calls throw", () => {
  beforeEach(() => {
    // Plant a live provider whose list methods throw, simulating a stale-cache
    // scenario. We use activateLiveProvider (not a getCrmProvider spy) because
    // getSourceInfo() reads from the same module's activeProvider directly.
    activateLiveProvider({
      source: "live",
      importedAt: null,
      listAccounts: () => {
        throw new Error("Salesforce CRM data is unavailable (cache is 20 min old)");
      },
      listContacts: () => {
        throw new Error("Salesforce CRM data is unavailable (cache is 20 min old)");
      },
      listAssets: () => {
        throw new Error("Salesforce CRM data is unavailable (cache is 20 min old)");
      },
      listServiceLocations: () => {
        throw new Error("Salesforce CRM data is unavailable (cache is 20 min old)");
      },
    });
  });

  afterEach(() => {
    resetCrmProvider();
  });

  it("returns 200 (not 500) with zero counts and liveError populated", async () => {
    const res = await request(app).get("/api/crm/source");

    const accounts = await request(app).get("/api/crm/accounts");
    expect(res.status).toBe(200);
    expect(res.body.source).toBe("live");
    expect(res.body.accountCount).toBe(0);
    expect(res.body.contactCount).toBe(0);
    expect(res.body.assetCount).toBe(0);
    expect(res.body.liveError).toMatch(/unavailable/i);
  });
});
