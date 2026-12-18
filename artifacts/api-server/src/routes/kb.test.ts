import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import request from "supertest";
import app from "../app";
import * as kbStore from "../lib/kb-store";
import { GraphSharePointProvider, MockKbProvider, PostgresKbProvider } from "../lib/kb-store";
import * as graphClient from "../lib/graph-client";
import * as d365crmDb from "../lib/d365crm-db";
import * as caseFileAttachmentStore from "../lib/case-file-attachment-store";
import * as fileAttachmentStore from "../lib/file-attachment-store";

// Default the active provider to MockKbProvider for the seed-article route tests
// even when AZURE_PG_* credentials are present in the test environment.
kbStore.setKbProvider(new MockKbProvider());

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

vi.mock("../lib/graph-client", async (importOriginal) => {
  const mod = await importOriginal<typeof graphClient>();
  return {
    ...mod,
    readGraphCredentials: vi.fn(() => ({ ok: false, missing: ["GRAPH_TENANT_ID", "GRAPH_CLIENT_ID", "GRAPH_CLIENT_SECRET", "GRAPH_MAILBOX_USER"] })),
    getGraphToken: vi.fn(async () => null),
    checkGraphHealth: vi.fn(async () => ({ status: "missing_credentials" as const, error: null })),
  };
});

// ---------------------------------------------------------------------------
// GET /api/kb — list articles
// ---------------------------------------------------------------------------
describe("GET /api/kb", () => {
  it("returns 200 with mock seed articles", async () => {
    const res = await request(app).get("/api/kb");
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body.length).toBeGreaterThan(0);
    const first = res.body[0];
    expect(first).toHaveProperty("id");
    expect(first).toHaveProperty("caseId");
    expect(first).toHaveProperty("caseTitle");
    expect(first).toHaveProperty("rootCause");
    expect(first).toHaveProperty("summary");
    expect(first).toHaveProperty("steps");
    expect(Array.isArray(first.steps)).toBe(true);
  });

  it("returns 200 with an empty array when provider has no articles", async () => {
    const emptyProvider: kbStore.KbProvider = {
      source: "mock",
      listArticles: async () => [],
      getArticle: async () => null,
      saveArticle: async () => ({ id: "x", caseId: "c", caseTitle: "t", rootCause: "Hardware", category: "Hardware", summary: "s", steps: [], createdAt: "now" }),
      searchArticles: async () => [],
    };
    const original = kbStore.getKbProvider();
    kbStore.setKbProvider(emptyProvider);
    const res = await request(app).get("/api/kb");
    kbStore.setKbProvider(original);
    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
  });

  it("returns 503 when provider throws", async () => {
    const failProvider: kbStore.KbProvider = {
      source: "mock",
      listArticles: async () => { throw new Error("storage failure"); },
      getArticle: async () => null,
      saveArticle: async () => { throw new Error("storage failure"); },
      searchArticles: async () => { throw new Error("storage failure"); },
    };
    const original = kbStore.getKbProvider();
    kbStore.setKbProvider(failProvider);
    const res = await request(app).get("/api/kb");
    kbStore.setKbProvider(original);
    expect(res.status).toBe(503);
    expect(res.body.error).toContain("storage failure");
  });
});

describe("GET /api/kb/:id/file", () => {
  it("streams a PDF through TechDesk with its original content type", async () => {
    const original = kbStore.getKbProvider();
    kbStore.setKbProvider({
      source: "mock",
      listArticles: async () => [],
      getArticle: async () => null,
      saveArticle: async input => ({ ...input, id: "saved", createdAt: "now" }),
      searchArticles: async () => [],
      getDocumentFile: async id => ({
        id,
        name: "Calibration guide.pdf",
        contentType: "application/pdf",
        sizeBytes: 7,
        content: Buffer.from("pdfdata"),
      }),
    });
    const res = await request(app).get("/api/kb/doc-guide/file");
    kbStore.setKbProvider(original);

    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("application/pdf");
    expect(res.headers["content-disposition"]).toContain('inline; filename="Calibration guide.pdf"');
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
  });
});

// ---------------------------------------------------------------------------
// GET /api/kb/search — search articles
// ---------------------------------------------------------------------------
describe("GET /api/kb/search", () => {
  it("returns matching articles for a query matching caseTitle or summary", async () => {
    const res = await request(app).get("/api/kb/search?q=firmware");
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body.length).toBeGreaterThan(0);
    res.body.forEach((a: { caseTitle: string; summary: string }) => {
      const text = `${a.caseTitle} ${a.summary}`.toLowerCase();
      expect(text).toContain("firmware");
    });
  });

  it("matches articles by caseId", async () => {
    // CASE-0981 is kb-001 in the seed data
    const res = await request(app).get("/api/kb/search?q=CASE-0981");
    expect(res.status).toBe(200);
    expect(res.body.length).toBeGreaterThan(0);
    expect(res.body[0].caseId).toBe("CASE-0981");
  });

  it("matches articles by step text", async () => {
    // "burn-in test" appears only in kb-001 step text, not in title/summary
    const res = await request(app).get("/api/kb/search?q=burn-in+test");
    expect(res.status).toBe(200);
    expect(res.body.length).toBeGreaterThan(0);
    const ids: string[] = res.body.map((a: { id: string }) => a.id);
    expect(ids).toContain("kb-001");
  });

  it("returns 400 when q param is missing", async () => {
    const res = await request(app).get("/api/kb/search");
    expect(res.status).toBe(400);
  });

  it("returns empty array for a query matching nothing", async () => {
    const res = await request(app).get("/api/kb/search?q=zzznomatch999");
    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// GET /api/kb/:id — get single article
// ---------------------------------------------------------------------------
describe("GET /api/kb/:id", () => {
  it("returns a specific article by id", async () => {
    const res = await request(app).get("/api/kb/kb-001");
    expect(res.status).toBe(200);
    expect(res.body.id).toBe("kb-001");
  });

  it("returns 404 for unknown id", async () => {
    const res = await request(app).get("/api/kb/does-not-exist");
    expect(res.status).toBe(404);
  });
});

// ---------------------------------------------------------------------------
// POST /api/kb — save article
// ---------------------------------------------------------------------------
describe("POST /api/kb", () => {
  it("saves a new article and returns the saved shape", async () => {
    const input = {
      caseId: "CASE-9999",
      caseTitle: "Test resolution article",
      rootCause: "Software",
      category: "Software",
      summary: "A test article created from a resolved case.",
      steps: [
        { id: "s1", text: "Check the logs." },
        { id: "s2", text: "Restart the service." },
      ],
    };
    const res = await request(app).post("/api/kb").send(input);
    expect(res.status).toBe(200);
    expect(res.body.caseId).toBe("CASE-9999");
    expect(res.body.caseTitle).toBe("Test resolution article");
    expect(res.body.id).toBeTruthy();
    expect(res.body.steps).toHaveLength(2);
    expect(res.body.createdAt).toBeTruthy();
  });

  it("returns 400 for a missing required field", async () => {
    const res = await request(app).post("/api/kb").send({
      caseId: "CASE-9999",
      // missing caseTitle, rootCause, category, summary
    });
    expect(res.status).toBe(400);
  });

  it("returns 503 when provider throws on save", async () => {
    const original = kbStore.getKbProvider();
    const failProvider: kbStore.KbProvider = {
      source: "mock",
      listArticles: async () => [],
      getArticle: async () => null,
      saveArticle: async () => { throw new Error("SP write failed"); },
      searchArticles: async () => [],
    };
    kbStore.setKbProvider(failProvider);
    const input = {
      caseId: "CASE-9999",
      caseTitle: "Test",
      rootCause: "Software",
      category: "Software",
      summary: "Test summary",
      steps: [],
    };
    const res = await request(app).post("/api/kb").send(input);
    kbStore.setKbProvider(original);
    expect(res.status).toBe(503);
    expect(res.body.error).toContain("SP write failed");
  });
});

// ---------------------------------------------------------------------------
// GET /api/graph/status — sharepoint field
// ---------------------------------------------------------------------------
describe("GET /api/graph/status — sharepoint field", () => {
  it("includes sharepoint field with missing_credentials when using mock KB provider", async () => {
    const res = await request(app).get("/api/graph/status");
    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty("sharepoint");
    expect(res.body.sharepoint.status).toBe("missing_credentials");
  });

  it("includes connected sharepoint status when Graph SharePoint provider is active", async () => {
    vi.mocked(graphClient.checkGraphHealth).mockResolvedValueOnce({ status: "connected", error: null });
    const spProvider: kbStore.KbProvider = {
      source: "graph",
      listArticles: async () => [],
      getArticle: async () => null,
      saveArticle: async () => ({ id: "x", caseId: "c", caseTitle: "t", rootCause: "Hardware", category: "Hardware", summary: "s", steps: [], createdAt: "now" }),
      searchArticles: async () => [],
    };
    const original = kbStore.getKbProvider();
    kbStore.setKbProvider(spProvider);
    const res = await request(app).get("/api/graph/status");
    kbStore.setKbProvider(original);
    expect(res.status).toBe(200);
    expect(res.body.sharepoint.status).toBe("connected");
  });
});

// ---------------------------------------------------------------------------
// activateGraphSharePointIfConfigured
// ---------------------------------------------------------------------------
describe("activateGraphSharePointIfConfigured", () => {
  let originalProvider: kbStore.KbProvider;

  beforeEach(() => {
    originalProvider = kbStore.getKbProvider();
  });

  afterEach(() => {
    kbStore.setKbProvider(originalProvider);
  });

  it("stays with mock when Graph credentials are absent", () => {
    vi.mocked(graphClient.readGraphCredentials).mockReturnValueOnce({
      ok: false,
      missing: ["GRAPH_TENANT_ID"],
    });
    kbStore.activateGraphSharePointIfConfigured();
    expect(kbStore.getKbProvider().source).toBe("mock");
  });

  it("stays with mock when SHAREPOINT_HOSTNAME is missing", () => {
    vi.mocked(graphClient.readGraphCredentials).mockReturnValueOnce({
      ok: true,
      creds: { tenantId: "t", clientId: "c", clientSecret: "s" },
    });
    const origHostname = process.env["SHAREPOINT_HOSTNAME"];
    const origSitePath = process.env["SHAREPOINT_SITE_PATH"];
    delete process.env["SHAREPOINT_HOSTNAME"];
    delete process.env["SHAREPOINT_SITE_PATH"];
    kbStore.activateGraphSharePointIfConfigured();
    process.env["SHAREPOINT_HOSTNAME"] = origHostname;
    process.env["SHAREPOINT_SITE_PATH"] = origSitePath;
    expect(kbStore.getKbProvider().source).toBe("mock");
  });

  it("activates GraphSharePointProvider when all credentials present", () => {
    vi.mocked(graphClient.readGraphCredentials).mockReturnValueOnce({
      ok: true,
      creds: { tenantId: "t", clientId: "c", clientSecret: "s" },
    });
    const origHostname = process.env["SHAREPOINT_HOSTNAME"];
    const origSitePath = process.env["SHAREPOINT_SITE_PATH"];
    process.env["SHAREPOINT_HOSTNAME"] = "contoso.sharepoint.com";
    process.env["SHAREPOINT_SITE_PATH"] = "/sites/TechDesk";
    kbStore.activateGraphSharePointIfConfigured();
    process.env["SHAREPOINT_HOSTNAME"] = origHostname;
    process.env["SHAREPOINT_SITE_PATH"] = origSitePath;
    expect(kbStore.getKbProvider().source).toBe("graph");
  });
});

// ---------------------------------------------------------------------------
// GraphSharePointProvider — integration smoke tests (recorded Graph fixtures)
//
// These tests verify the full live path without real network calls:
//   MSAL token (mocked) → fetch (stubbed with recorded fixtures) →
//   POST /sites/{siteId}/lists/{listId}/items → SP field mapping →
//   KBArticle response.
//
// Mirrors the email/Teams Graph smoke-test pattern in email.test.ts and
// teams.test.ts — mock getGraphToken to supply a fake bearer token, then
// stub global fetch with pre-recorded Graph response shapes.
// ---------------------------------------------------------------------------

describe("GraphSharePointProvider — end-to-end smoke tests (recorded fixtures)", () => {
  const SITE_ID = "contoso.sharepoint.com,site-abc,web-xyz";
  const LIST_ID = "list-guid-1234";

  let originalProvider: kbStore.KbProvider;

  beforeEach(() => {
    originalProvider = kbStore.getKbProvider();
    vi.mocked(graphClient.getGraphToken).mockResolvedValue("fake-sp-token");
  });

  afterEach(() => {
    kbStore.setKbProvider(originalProvider);
    vi.mocked(graphClient.getGraphToken).mockResolvedValue(null);
    vi.unstubAllGlobals();
  });

  // -------------------------------------------------------------------------
  // saveArticle — correct POST payload and field mapping
  // -------------------------------------------------------------------------

  it("saveArticle POSTs correct fields to Graph and maps the response to KBArticle shape", async () => {
    // Recorded Graph response: the item the API returns after creation.
    const createdSpItem = {
      id: "42",
      fields: {
        Title: "API timeouts after cloud migration",
        CaseId: "CASE-SMOKE-01",
        CockpitId: "kb-smoke-id",
        RootCause: "Software",
        Category: "Software",
        Summary: "Smoke-test summary.",
        Steps: JSON.stringify([
          { id: "s1", text: "Step one." },
          { id: "s2", text: "Step two." },
        ]),
        Created: "2024-07-15T10:00:00Z",
      },
    };

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => createdSpItem,
      text: async () => "",
    } as unknown as Response);
    vi.stubGlobal("fetch", fetchMock);

    kbStore.setKbProvider(new GraphSharePointProvider("contoso.sharepoint.com", "/sites/TechDesk", { siteId: SITE_ID, listId: LIST_ID }));

    const input = {
      caseId: "CASE-SMOKE-01",
      caseTitle: "API timeouts after cloud migration",
      rootCause: "Software",
      category: "Software",
      summary: "Smoke-test summary.",
      steps: [
        { id: "s1", text: "Step one." },
        { id: "s2", text: "Step two." },
      ],
    };

    const res = await request(app).post("/api/kb").send(input);

    expect(res.status).toBe(200);
    expect(res.body.caseId).toBe("CASE-SMOKE-01");
    expect(res.body.caseTitle).toBe("API timeouts after cloud migration");
    expect(res.body.rootCause).toBe("Software");
    expect(res.body.category).toBe("Software");
    expect(res.body.summary).toBe("Smoke-test summary.");
    expect(res.body.steps).toHaveLength(2);
    expect(res.body.steps[0]).toMatchObject({ id: "s1", text: "Step one." });
    expect(res.body.steps[1]).toMatchObject({ id: "s2", text: "Step two." });
    expect(res.body.id).toBeTruthy();
    expect(res.body.createdAt).toBeTruthy();

    // Confirm the correct Graph endpoint was called with the bearer token.
    expect(fetchMock).toHaveBeenCalledWith(
      `https://graph.microsoft.com/v1.0/sites/${SITE_ID}/lists/${LIST_ID}/items`,
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          Authorization: "Bearer fake-sp-token",
          "Content-Type": "application/json",
        }),
      }),
    );

    // Confirm Steps is encoded as a JSON string (not an object) in the request body.
    const callBody = JSON.parse(
      (fetchMock.mock.calls[0] as [string, RequestInit])[1].body as string,
    ) as { fields: Record<string, string> };
    expect(callBody.fields.Title).toBe("API timeouts after cloud migration");
    expect(callBody.fields.CaseId).toBe("CASE-SMOKE-01");
    expect(callBody.fields.RootCause).toBe("Software");
    expect(callBody.fields.Category).toBe("Software");
    expect(callBody.fields.Summary).toBe("Smoke-test summary.");
    expect(typeof callBody.fields.Steps).toBe("string");
    const decodedSteps = JSON.parse(callBody.fields.Steps) as Array<{ id: string; text: string }>;
    expect(decodedSteps).toHaveLength(2);
    expect(decodedSteps[0]).toMatchObject({ id: "s1", text: "Step one." });
  });

  // -------------------------------------------------------------------------
  // Steps JSON round-trip: encode on save, decode correctly on listArticles
  // -------------------------------------------------------------------------

  it("Steps JSON encodes on save and decodes correctly on a subsequent listArticles call", async () => {
    const steps = [
      { id: "s1", text: "Run diagnostics to confirm error code." },
      { id: "s2", text: "Order replacement part via RMA." },
      { id: "s3", text: "Re-flash firmware at correct voltage." },
    ];

    const spItem = {
      id: "99",
      fields: {
        Title: "Steps round-trip test",
        CaseId: "CASE-STEPS-01",
        CockpitId: "kb-steps-id",
        RootCause: "Hardware",
        Category: "Hardware",
        Summary: "Round-trip steps encoding test.",
        Steps: JSON.stringify(steps),
        Created: "2024-06-01T09:00:00Z",
      },
    };

    // fetchMock: first call is saveArticle POST, second call is listArticles GET.
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => spItem,
        text: async () => "",
      } as unknown as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ value: [spItem] }),
        text: async () => "",
      } as unknown as Response);
    vi.stubGlobal("fetch", fetchMock);

    kbStore.setKbProvider(new GraphSharePointProvider("contoso.sharepoint.com", "/sites/TechDesk", { siteId: SITE_ID, listId: LIST_ID }));

    // Save the article.
    const saveRes = await request(app).post("/api/kb").send({
      caseId: "CASE-STEPS-01",
      caseTitle: "Steps round-trip test",
      rootCause: "Hardware",
      category: "Hardware",
      summary: "Round-trip steps encoding test.",
      steps,
    });
    expect(saveRes.status).toBe(200);

    // List articles and confirm the saved item appears with correctly decoded steps.
    const listRes = await request(app).get("/api/kb");
    expect(listRes.status).toBe(200);
    const article = (listRes.body as Array<{ caseId: string; steps: typeof steps }>).find(
      (a) => a.caseId === "CASE-STEPS-01",
    );
    expect(article).toBeDefined();
    expect(article!.steps).toHaveLength(3);
    expect(article!.steps[0]).toMatchObject({ id: "s1", text: "Run diagnostics to confirm error code." });
    expect(article!.steps[1]).toMatchObject({ id: "s2", text: "Order replacement part via RMA." });
    expect(article!.steps[2]).toMatchObject({ id: "s3", text: "Re-flash firmware at correct voltage." });
  });

  // -------------------------------------------------------------------------
  // Field mapping: CockpitId used as article id; fallback to sp-{itemId}
  // -------------------------------------------------------------------------

  it("spItemToArticle uses CockpitId as article id and falls back to sp-{itemId} when absent", async () => {
    const withCockpitId = {
      id: "10",
      fields: {
        Title: "With CockpitId",
        CaseId: "CASE-A",
        CockpitId: "kb-custom-id",
        RootCause: "Software",
        Category: "Software",
        Summary: "Has a CockpitId.",
        Steps: "[]",
      },
    };
    const withoutCockpitId = {
      id: "11",
      fields: {
        Title: "No CockpitId",
        CaseId: "CASE-B",
        RootCause: "Hardware",
        Category: "Hardware",
        Summary: "No CockpitId field.",
        Steps: "[]",
      },
    };

    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ value: [withCockpitId, withoutCockpitId] }),
      text: async () => "",
    } as unknown as Response));

    kbStore.setKbProvider(new GraphSharePointProvider("contoso.sharepoint.com", "/sites/TechDesk", { siteId: SITE_ID, listId: LIST_ID }));

    const res = await request(app).get("/api/kb");
    expect(res.status).toBe(200);
    const ids: string[] = res.body.map((a: { id: string }) => a.id);
    expect(ids).toContain("kb-custom-id");  // CockpitId used when present
    expect(ids).toContain("sp-11");          // sp-{itemId} fallback when absent
  });

  // -------------------------------------------------------------------------
  // Error paths
  // -------------------------------------------------------------------------

  it("returns 503 when Graph returns a non-OK response on saveArticle", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: false,
      status: 403,
      text: async () => "Forbidden — Sites.ReadWrite.All not granted",
    } as unknown as Response));

    kbStore.setKbProvider(new GraphSharePointProvider("contoso.sharepoint.com", "/sites/TechDesk", { siteId: SITE_ID, listId: LIST_ID }));

    const res = await request(app).post("/api/kb").send({
      caseId: "CASE-ERR",
      caseTitle: "Error case",
      rootCause: "Software",
      category: "Software",
      summary: "Should fail with 403.",
      steps: [],
    });
    expect(res.status).toBe(503);
    expect(res.body.error).toContain("403");
  });

  it("returns 503 when getGraphToken is null (no credentials configured)", async () => {
    vi.mocked(graphClient.getGraphToken).mockResolvedValue(null);

    kbStore.setKbProvider(new GraphSharePointProvider("contoso.sharepoint.com", "/sites/TechDesk", { siteId: SITE_ID, listId: LIST_ID }));

    const res = await request(app).post("/api/kb").send({
      caseId: "CASE-NOAUTH",
      caseTitle: "No auth token",
      rootCause: "Software",
      category: "Software",
      summary: "Should fail without token.",
      steps: [],
    });
    expect(res.status).toBe(503);
    expect(res.body.error).toContain("token");
  });

  it("returns 503 when Graph list fetch fails on listArticles", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: false,
      status: 503,
      text: async () => "Service Unavailable",
    } as unknown as Response));

    kbStore.setKbProvider(new GraphSharePointProvider("contoso.sharepoint.com", "/sites/TechDesk", { siteId: SITE_ID, listId: LIST_ID }));

    const res = await request(app).get("/api/kb");
    expect(res.status).toBe(503);
    expect(res.body.error).toContain("503");
  });

  // -------------------------------------------------------------------------
  // Pagination: @odata.nextLink across two pages
  // -------------------------------------------------------------------------

  it("listArticles follows @odata.nextLink and returns items from all pages", async () => {
    const page1Items = [
      {
        id: "1",
        fields: {
          Title: "Article Page One A",
          CaseId: "CASE-P1-01",
          CockpitId: "kb-p1-01",
          RootCause: "Software",
          Category: "Software",
          Summary: "Page 1 first article.",
          Steps: "[]",
          Created: "2024-01-01T00:00:00Z",
        },
      },
      {
        id: "2",
        fields: {
          Title: "Article Page One B",
          CaseId: "CASE-P1-02",
          CockpitId: "kb-p1-02",
          RootCause: "Hardware",
          Category: "Hardware",
          Summary: "Page 1 second article.",
          Steps: "[]",
          Created: "2024-01-02T00:00:00Z",
        },
      },
    ];

    const page2Items = [
      {
        id: "3",
        fields: {
          Title: "Article Page Two A",
          CaseId: "CASE-P2-01",
          CockpitId: "kb-p2-01",
          RootCause: "Configuration",
          Category: "Configuration",
          Summary: "Page 2 article.",
          Steps: "[]",
          Created: "2024-01-03T00:00:00Z",
        },
      },
    ];

    const nextLinkUrl =
      `https://graph.microsoft.com/v1.0/sites/${SITE_ID}/lists/${LIST_ID}/items?$expand=fields&$top=200&$skiptoken=page2token`;

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ value: page1Items, "@odata.nextLink": nextLinkUrl }),
        text: async () => "",
      } as unknown as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ value: page2Items }),
        text: async () => "",
      } as unknown as Response);
    vi.stubGlobal("fetch", fetchMock);

    kbStore.setKbProvider(new GraphSharePointProvider("contoso.sharepoint.com", "/sites/TechDesk", { siteId: SITE_ID, listId: LIST_ID }));

    const res = await request(app).get("/api/kb");
    expect(res.status).toBe(200);

    // All three items — two from page 1 and one from page 2 — must be present.
    expect(res.body).toHaveLength(3);
    const caseIds: string[] = res.body.map((a: { caseId: string }) => a.caseId);
    expect(caseIds).toContain("CASE-P1-01");
    expect(caseIds).toContain("CASE-P1-02");
    expect(caseIds).toContain("CASE-P2-01");

    // The app may have a background startup read sharing this provider, so
    // don't assume this request is the only caller. The pagination request
    // itself must still follow the exact nextLink returned by the first page.
    const nextLinkCall = fetchMock.mock.calls.find(
      ([url]) => url === nextLinkUrl,
    );
    expect(nextLinkCall).toBeDefined();
  });

  // -------------------------------------------------------------------------
  // Pagination: PAGE_LIMIT guard stops runaway nextLink loops
  // -------------------------------------------------------------------------

  it("stops fetching after PAGE_LIMIT (50) pages when @odata.nextLink never terminates", async () => {
    // Every page returns one item plus a nextLink — this would loop forever
    // without the PAGE_LIMIT guard capping iteration at 50.
    const loopNextLink =
      `https://graph.microsoft.com/v1.0/sites/${SITE_ID}/lists/${LIST_ID}/items?$expand=fields&$skiptoken=loop`;

    let callCount = 0;
    const fetchMock = vi.fn().mockImplementation(async () => {
      callCount++;
      return {
        ok: true,
        json: async () => ({
          value: [
            {
              id: String(callCount),
              fields: {
                Title: `Loop article ${callCount}`,
                CaseId: `CASE-LOOP-${callCount}`,
                CockpitId: `kb-loop-${callCount}`,
                RootCause: "Software",
                Category: "Software",
                Summary: `Looping page ${callCount}.`,
                Steps: "[]",
              },
            },
          ],
          "@odata.nextLink": loopNextLink,
        }),
        text: async () => "",
      } as unknown as Response;
    });
    vi.stubGlobal("fetch", fetchMock);

    kbStore.setKbProvider(new GraphSharePointProvider("contoso.sharepoint.com", "/sites/TechDesk", { siteId: SITE_ID, listId: LIST_ID }));

    const res = await request(app).get("/api/kb");
    expect(res.status).toBe(200);

    // The PAGE_LIMIT is 50 — fetch must be called exactly 50 times and then stop.
    expect(fetchMock).toHaveBeenCalledTimes(50);

    // Each page contributes one item, so the result must contain exactly 50 articles.
    expect(res.body).toHaveLength(50);
  });

  it("handles malformed Steps JSON gracefully — returns empty steps array", async () => {
    const badStepsItem = {
      id: "77",
      fields: {
        Title: "Malformed steps article",
        CaseId: "CASE-BAD-JSON",
        CockpitId: "kb-bad-steps",
        RootCause: "Software",
        Category: "Software",
        Summary: "Steps field contains invalid JSON.",
        Steps: "NOT_VALID_JSON{{",
      },
    };

    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ value: [badStepsItem] }),
      text: async () => "",
    } as unknown as Response));

    kbStore.setKbProvider(new GraphSharePointProvider("contoso.sharepoint.com", "/sites/TechDesk", { siteId: SITE_ID, listId: LIST_ID }));

    const res = await request(app).get("/api/kb");
    expect(res.status).toBe(200);
    const article = (res.body as Array<{ caseId: string; steps: unknown[] }>).find(
      (a) => a.caseId === "CASE-BAD-JSON",
    );
    expect(article).toBeDefined();
    expect(article!.steps).toEqual([]);
  });

  // -------------------------------------------------------------------------
  // GET /api/kb/:id — lookup by CockpitId when GraphSharePointProvider is active
  // -------------------------------------------------------------------------

  it("GET /api/kb/:id resolves an article by its CockpitId when GraphSharePointProvider is active", async () => {
    const spItem = {
      id: "55",
      fields: {
        Title: "SSO failure after IdP migration",
        CaseId: "CASE-ID-01",
        CockpitId: "kb-cockpit-id-123",
        RootCause: "Configuration",
        Category: "Configuration",
        Summary: "Summary for cockpit-id lookup test.",
        Steps: JSON.stringify([{ id: "s1", text: "Verify entityID mismatch." }]),
        Created: "2024-05-10T08:00:00Z",
      },
    };

    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ value: [spItem] }),
      text: async () => "",
    } as unknown as Response));

    kbStore.setKbProvider(new GraphSharePointProvider("contoso.sharepoint.com", "/sites/TechDesk", { siteId: SITE_ID, listId: LIST_ID }));

    const res = await request(app).get("/api/kb/kb-cockpit-id-123");
    expect(res.status).toBe(200);
    expect(res.body.id).toBe("kb-cockpit-id-123");
    expect(res.body.caseId).toBe("CASE-ID-01");
    expect(res.body.caseTitle).toBe("SSO failure after IdP migration");
    expect(res.body.steps).toHaveLength(1);
    expect(res.body.steps[0]).toMatchObject({ id: "s1", text: "Verify entityID mismatch." });
  });

  // -------------------------------------------------------------------------
  // GET /api/kb/:id — lookup by sp-{itemId} fallback
  // -------------------------------------------------------------------------

  it("GET /api/kb/:id resolves an article by its sp-{itemId} fallback id when CockpitId is absent", async () => {
    const spItemNoCockpitId = {
      id: "66",
      fields: {
        Title: "No CockpitId fallback article",
        CaseId: "CASE-ID-02",
        // CockpitId intentionally omitted — id should fall back to sp-66
        RootCause: "Hardware",
        Category: "Hardware",
        Summary: "Summary for sp-{itemId} fallback lookup test.",
        Steps: JSON.stringify([{ id: "s1", text: "Check hardware logs." }]),
        Created: "2024-04-20T12:00:00Z",
      },
    };

    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ value: [spItemNoCockpitId] }),
      text: async () => "",
    } as unknown as Response));

    kbStore.setKbProvider(new GraphSharePointProvider("contoso.sharepoint.com", "/sites/TechDesk", { siteId: SITE_ID, listId: LIST_ID }));

    const res = await request(app).get("/api/kb/sp-66");
    expect(res.status).toBe(200);
    expect(res.body.id).toBe("sp-66");
    expect(res.body.caseId).toBe("CASE-ID-02");
    expect(res.body.caseTitle).toBe("No CockpitId fallback article");
    expect(res.body.steps).toHaveLength(1);
    expect(res.body.steps[0]).toMatchObject({ id: "s1", text: "Check hardware logs." });
  });

  // -------------------------------------------------------------------------
  // GET /api/kb/:id — 404 for id matching neither CockpitId nor sp-{itemId}
  // -------------------------------------------------------------------------

  it("GET /api/kb/:id returns 404 when the id matches neither CockpitId nor sp-{itemId}", async () => {
    const spItem = {
      id: "77",
      fields: {
        Title: "Some article",
        CaseId: "CASE-ID-03",
        CockpitId: "kb-real-id",
        RootCause: "Software",
        Category: "Software",
        Summary: "This article exists but not under the requested id.",
        Steps: "[]",
        Created: "2024-03-01T00:00:00Z",
      },
    };

    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ value: [spItem] }),
      text: async () => "",
    } as unknown as Response));

    kbStore.setKbProvider(new GraphSharePointProvider("contoso.sharepoint.com", "/sites/TechDesk", { siteId: SITE_ID, listId: LIST_ID }));

    const res = await request(app).get("/api/kb/kb-does-not-exist");
    expect(res.status).toBe(404);
  });

  it("refuses to fall back to SharePoint system lists like Content and Structure Reports", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes("/sites/contoso.sharepoint.com:")) {
        return { ok: true, json: async () => ({ id: SITE_ID }), text: async () => "" } as unknown as Response;
      }
      if (url.includes(`/sites/${SITE_ID}/lists`)) {
        return {
          ok: true,
          json: async () => ({
            value: [
              { id: "sys-1", displayName: "Content and Structure Reports", list: { template: "genericList", hidden: false } },
              { id: "doc-lib", displayName: "Documents", list: { template: "documentLibrary", hidden: false } },
            ],
          }),
          text: async () => "",
        } as unknown as Response;
      }
      throw new Error(`Unexpected URL: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const provider = new GraphSharePointProvider("contoso.sharepoint.com", "/sites/TechDesk");
    await expect(provider.listArticles()).rejects.toThrow(/No dedicated Knowledge Base list found/);
  });
});

// ---------------------------------------------------------------------------
// PostgresKbProvider + KB file attachments + zero-copy promotion
// ---------------------------------------------------------------------------
describe("PostgresKbProvider and KB attachment routes", () => {
  let originalProvider: kbStore.KbProvider;

  beforeEach(() => {
    originalProvider = kbStore.getKbProvider();
    fileAttachmentStore.__resetFileAttachmentPointersForTests();
  });

  afterEach(() => {
    kbStore.setKbProvider(originalProvider);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("saves, lists, fetches, and searches articles in PostgreSQL while merging SharePoint Documents search", async () => {
    const storedRows: Array<Record<string, unknown>> = [];
    const fakePool = {
      query: vi.fn(async (sql: string, params?: unknown[]) => {
        if (sql.includes("INSERT INTO crm.techdesk_kb_articles")) {
          const row = {
            id: params![0],
            case_id: params![1],
            case_title: params![2],
            root_cause: params![3],
            category: params![4],
            summary: params![5],
            steps: JSON.parse(String(params![6])),
            created_by: params![7],
            created_at: new Date("2026-12-15T10:00:00Z"),
          };
          storedRows.unshift(row);
          return { rows: [row], rowCount: 1 };
        }
        if (sql.includes("WHERE id = $1")) {
          const found = storedRows.find(r => r.id === params![0]);
          return { rows: found ? [found] : [], rowCount: found ? 1 : 0 };
        }
        return { rows: storedRows, rowCount: storedRows.length };
      }),
    };
    vi.spyOn(d365crmDb, "getD365CrmPool").mockReturnValue(fakePool as unknown as ReturnType<typeof d365crmDb.getD365CrmPool>);
    vi.mocked(graphClient.getGraphToken).mockResolvedValue("fake-doc-token");

    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes("/sites/contoso.sharepoint.com:")) {
        return Response.json({ id: "sp-site-99" });
      }
      if (url.includes("/drive/root/search")) {
        return Response.json({
          value: [
            {
              id: "manual-77",
              name: "LoadCell-Calibration-SOP.pdf",
              webUrl: "https://contoso.sharepoint.com/docs/LoadCell.pdf",
              createdDateTime: "2026-01-10T00:00:00Z",
              description: "Official load cell SOP",
              file: { mimeType: "application/pdf" },
            },
          ],
        });
      }
      throw new Error(`Unexpected Graph URL: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    kbStore.setKbProvider(new PostgresKbProvider({
      sharePoint: { hostname: "contoso.sharepoint.com", sitePath: "/sites/TechSupport" },
    }));

    const saveRes = await request(app).post("/api/kb").send({
      caseId: "CASE-01099",
      caseTitle: "Load cell drift after firmware update",
      rootCause: "Calibration",
      category: "Hardware",
      summary: "Recalibrate load cell zero-point offset after updating controller firmware.",
      steps: [{ id: "s1", text: "Run zero-point calibration routine." }],
    });
    expect(saveRes.status).toBe(200);
    expect(saveRes.body.id).toMatch(/^kb-/);
    expect(saveRes.body.caseId).toBe("CASE-01099");

    const getRes = await request(app).get(`/api/kb/${saveRes.body.id}`);
    expect(getRes.status).toBe(200);
    expect(getRes.body.caseTitle).toBe("Load cell drift after firmware update");

    const searchRes = await request(app).get("/api/kb/search?q=load+cell");
    expect(searchRes.status).toBe(200);
    const ids = (searchRes.body as Array<{ id: string }>).map(a => a.id);
    expect(ids).toContain(saveRes.body.id);
    expect(ids).toContain("doc-manual-77");
  });

  it("supports zero-copy promotion of a case attachment onto a KB article sharing the same storage key", async () => {
    vi.spyOn(d365crmDb, "getD365CrmPool").mockReturnValue(null);
    kbStore.setKbProvider(new MockKbProvider());

    vi.spyOn(caseFileAttachmentStore, "getCaseFileAttachment").mockResolvedValue({
      id: "case-att-1",
      caseId: "CASE-01042",
      objectPath: "blob-11111111-2222-3333-4444-555555555555",
      name: "wiring-diagram.pdf",
      sizeBytes: 1234,
      contentType: "application/pdf",
      sha256: "abc123deadbeef",
      uploadedBy: "Test Agent",
      uploadedAt: "2026-12-15T10:00:00.000Z",
      status: "ready",
    });

    const promoteRes = await request(app)
      .post("/api/kb/kb-001/attachments/promote")
      .send({ caseId: "CASE-01042", attachmentId: "case-att-1" });
    expect(promoteRes.status).toBe(201);
    expect(promoteRes.body).toMatchObject({
      articleId: "kb-001",
      name: "wiring-diagram.pdf",
      sizeBytes: 1234,
      contentType: "application/pdf",
      sha256: "abc123deadbeef",
    });

    const listRes = await request(app).get("/api/kb/kb-001/attachments");
    expect(listRes.status).toBe(200);
    expect(listRes.body).toHaveLength(1);

    const pointer = await fileAttachmentStore.getFileAttachmentPointer("kb_article", "kb-001", promoteRes.body.id);
    expect(pointer?.storageKey).toBe("blob-11111111-2222-3333-4444-555555555555");
  });
});
