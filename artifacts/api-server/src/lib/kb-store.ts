import { randomUUID } from "node:crypto";
import type { KBArticle, KBArticleInput } from "@workspace/api-zod";
import { isAzurePostgresConfigured } from "@workspace/db/azure-config";
import { getD365CrmPool } from "./d365crm-db.js";
import { fetchCaseFile } from "./case-file-storage.js";
import { getFileAttachmentPointerById } from "./file-attachment-store.js";
import { getGraphToken, GRAPH_BASE, readGraphCredentials } from "./graph-client";
import { logger } from "./logger";

/**
 * Knowledge Base provider seam — same pattern as EmailProvider / TeamsProvider.
 *
 * Implementations:
 *   - PostgresKbProvider (primary when Azure PostgreSQL is configured): persists
 *     KB articles in `crm.techdesk_kb_articles` and optionally searches the
 *     SharePoint Documents library for reference manuals/SOPs.
 *   - GraphSharePointProvider: persists articles in an explicit SharePoint KB list
 *     via Microsoft Graph (no unsafe system-list fallback).
 *   - MockKbProvider (default): in-memory articles seeded with demo data;
 *     always available with no credentials.
 *
 * Routes never see which implementation is active.
 */
export interface KbProvider {
  /** Source identifier for status endpoints. */
  readonly source: "mock" | "graph" | "postgres";
  /** True when SharePoint Documents library search is active on this provider. */
  readonly hasSharePointDocuments?: boolean;
  listArticles(): Promise<KBArticle[]>;
  getArticle(id: string): Promise<KBArticle | null>;
  saveArticle(input: KBArticleInput, createdBy?: string): Promise<KBArticle>;
  searchArticles(query: string): Promise<KBArticle[]>;
  getDocumentFile?(id: string): Promise<KbDocumentFile | null>;
}

export interface KbDocumentFile {
  id: string;
  name: string;
  contentType: string;
  sizeBytes: number;
  content: Buffer;
}

// ---------------------------------------------------------------------------
// Mock provider — mirrors the demo data from the cockpit's mock-data.ts
// ---------------------------------------------------------------------------

const SEED_ARTICLES: KBArticle[] = [
  {
    id: "kb-001", caseId: "CASE-0981", caseTitle: "Secondary unit red light after firmware update",
    rootCause: "Hardware", category: "Hardware",
    summary: "Customer's secondary processing unit displayed a persistent red light following a firmware update. Diagnostics confirmed a PSU fault on the B-rail caused by a voltage spike during flashing. Resolution was to replace the PSU (part PSU-2000W-B) and re-flash firmware at correct voltage.",
    steps: [
      { id: "s1", text: "Run onboard diagnostics to confirm error code E-402 (B-rail voltage fault)." },
      { id: "s2", text: "Order replacement PSU (part number PSU-2000W-B) via RMA process." },
      { id: "s3", text: "Schedule Field Service on-site visit for PSU swap." },
      { id: "s4", text: "Re-flash firmware at correct supply voltage after hardware replacement." },
      { id: "s5", text: "Run 30-minute burn-in test and confirm no recurrence before closing." },
    ],
    createdAt: "May 14, 2024",
  },
  {
    id: "kb-002", caseId: "CASE-0944", caseTitle: "SAML SSO login failure after IdP migration",
    rootCause: "Configuration", category: "Configuration",
    summary: "Customer's SSO stopped working after migrating their identity provider. The IdP entityID changed post-migration but the SP metadata on our side was never updated. Fix: obtain new metadata XML from customer's IT team and update SP configuration.",
    steps: [
      { id: "s1", text: "Capture SAML trace logs from the customer's browser (F12 → Network → SAMLResponse)." },
      { id: "s2", text: "Confirm entityID mismatch between IdP metadata and our SP config." },
      { id: "s3", text: "Request updated metadata XML from customer's IT administrator." },
      { id: "s4", text: "Upload new metadata XML in Admin → SSO → Service Provider settings." },
      { id: "s5", text: "Test login with a non-admin user account before closing." },
    ],
    createdAt: "Apr 02, 2024",
  },
  {
    id: "kb-003", caseId: "CASE-0912", caseTitle: "API timeouts after cloud migration",
    rootCause: "Software", category: "Software",
    summary: "After migrating to cloud infrastructure, API calls from the customer's integration began timing out. Root cause was the default 30s timeout in their middleware not accounting for new network latency. Fix: increase timeout and implement exponential backoff.",
    steps: [
      { id: "s1", text: "Reproduce timeout using customer's API key in staging environment." },
      { id: "s2", text: "Profile request latency — confirm p99 is above their middleware timeout threshold." },
      { id: "s3", text: "Advise customer to increase timeout setting to 120s in their integration config." },
      { id: "s4", text: "Recommend exponential backoff with max 3 retries for transient failures." },
      { id: "s5", text: "Monitor for 48 hours post-change to confirm resolution." },
    ],
    createdAt: "Mar 19, 2024",
  },
  {
    id: "kb-004", caseId: "CASE-0887", caseTitle: "User locked out — MFA device lost",
    rootCause: "User Error", category: "User Error",
    summary: "User was locked out after losing their MFA device and could not complete enrollment with the new device without admin bypass. Resolved by admin-initiated MFA reset and re-enrollment with device attestation verification.",
    steps: [
      { id: "s1", text: "Verify user identity via secondary channel (manager confirmation + employee ID)." },
      { id: "s2", text: "Admin navigates to Users → [User] → Security → Reset MFA." },
      { id: "s3", text: "Issue temporary bypass code (valid 1 hour) via secure channel." },
      { id: "s4", text: "Guide user through MFA re-enrollment with new device." },
      { id: "s5", text: "Confirm successful login and revoke bypass code." },
    ],
    createdAt: "Feb 28, 2024",
  },
  {
    id: "kb-005", caseId: "CASE-0855", caseTitle: "Data export failing for large datasets",
    rootCause: "Software", category: "Software",
    summary: "Customer's scheduled data exports were silently failing for datasets over 500k rows. Issue was an undocumented row limit in the export service. Workaround: split exports by date range; long-term fix deployed in v4.2.1.",
    steps: [
      { id: "s1", text: "Confirm export size is above 500k rows (check export job logs for truncation errors)." },
      { id: "s2", text: "Advise customer to split exports into smaller date ranges (e.g., monthly)." },
      { id: "s3", text: "If customer is on v4.2.0 or older, escalate for patch deployment to v4.2.1." },
      { id: "s4", text: "Validate fix by running a test export of 600k rows post-update." },
    ],
    createdAt: "Jan 11, 2024",
  },
];

/**
 * Returns true when the article contains the query string in any searchable
 * text field: caseId, caseTitle, rootCause, category, summary, or any step's
 * text. Both providers use this so search behaviour is consistent.
 */
function articleMatchesQuery(a: KBArticle, q: string): boolean {
  const searchableText = [
    a.caseId,
    a.caseTitle,
    a.rootCause,
    a.category,
    a.summary,
    ...a.steps.map(step => step.text),
  ].join(" ").toLowerCase();
  const terms = q.split(/\s+/).map(term => term.trim()).filter(Boolean);
  return terms.length > 0 && terms.every(term => searchableText.includes(term));
}

export class MockKbProvider implements KbProvider {
  readonly source = "mock" as const;
  private readonly articles: KBArticle[];

  constructor() {
    // Deep-copy so each provider instance is isolated.
    this.articles = SEED_ARTICLES.map(a => ({ ...a, steps: a.steps.map(s => ({ ...s })) }));
  }

  async listArticles(): Promise<KBArticle[]> {
    return [...this.articles];
  }

  async getArticle(id: string): Promise<KBArticle | null> {
    return this.articles.find(a => a.id === id) ?? null;
  }

  async getDocumentFile(_id: string): Promise<KbDocumentFile | null> {
    return null;
  }

  async saveArticle(input: KBArticleInput): Promise<KBArticle> {
    const article: KBArticle = {
      id: `kb-${Date.now()}`,
      caseId: input.caseId,
      caseTitle: input.caseTitle,
      rootCause: input.rootCause,
      category: input.category,
      summary: input.summary,
      steps: input.steps.map((s: KBArticle["steps"][number]) => ({ ...s })),
      createdAt: new Date().toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
    };
    this.articles.unshift(article);
    return article;
  }

  async searchArticles(query: string): Promise<KBArticle[]> {
    const q = query.toLowerCase().trim();
    if (!q) return this.listArticles();
    return this.articles.filter(a => articleMatchesQuery(a, q));
  }
}

// ---------------------------------------------------------------------------
// SharePoint Graph provider
// ---------------------------------------------------------------------------

/**
 * Returns the SharePoint hostname + site-path env vars, or a list of what's missing.
 * Note: base Graph credentials (GRAPH_TENANT_ID etc.) are checked separately.
 */
export function readKbCredentials():
  | { ok: true; hostname: string; sitePath: string }
  | { ok: false; missing: string[] } {
  const hostname = process.env["SHAREPOINT_HOSTNAME"];
  const sitePath = process.env["SHAREPOINT_SITE_PATH"];
  const missing: string[] = [];
  if (!hostname) missing.push("SHAREPOINT_HOSTNAME");
  if (!sitePath) missing.push("SHAREPOINT_SITE_PATH");
  if (missing.length) return { ok: false, missing };
  return { ok: true, hostname: hostname!, sitePath: sitePath! };
}

// ---------------------------------------------------------------------------
// SharePoint site + list resolution
// ---------------------------------------------------------------------------

interface SpList {
  id: string;
  displayName: string;
  list?: { template?: string; hidden?: boolean };
}

/**
 * Resolves the SharePoint site ID from hostname + site-path via Graph API.
 * E.g. hostname="contoso.sharepoint.com", sitePath="/sites/TechDesk"
 */
async function resolveSiteId(hostname: string, sitePath: string): Promise<string> {
  const token = await getGraphToken();
  if (!token) throw new Error("Graph token unavailable — cannot resolve SharePoint site ID");

  // Ensure leading slash
  const path = sitePath.startsWith("/") ? sitePath : `/${sitePath}`;
  const url = `${GRAPH_BASE}/sites/${encodeURIComponent(hostname)}:${path}`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Failed to resolve SharePoint site (${res.status}): ${text}`);
  }
  const data = (await res.json()) as { id: string };
  if (!data.id) throw new Error("SharePoint site response missing 'id' field");
  return data.id;
}

/**
 * Discovers the KB list within a site.
 * Preference order:
 *   1. List named "Articles" (case-insensitive)
 *   2. List named "Knowledge Base" or "KB" (case-insensitive)
 *   3. First non-hidden genericList on the site
 */
async function discoverKbList(siteId: string): Promise<string> {
  const token = await getGraphToken();
  if (!token) throw new Error("Graph token unavailable — cannot discover KB list");

  const url = `${GRAPH_BASE}/sites/${siteId}/lists?$select=id,displayName,list&$top=100`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Failed to list SharePoint lists (${res.status}): ${text}`);
  }
  const data = (await res.json()) as { value: SpList[] };
  const lists = data.value ?? [];

  // Only consider non-hidden generic lists (skip document libraries, system lists, etc.)
  const candidates = lists.filter(
    l => l.list?.template === "genericList" && !l.list?.hidden,
  );

  const PRIORITY_NAMES = ["articles", "knowledge base", "kb", "techdesk kb", "tech support kb"];
  for (const name of PRIORITY_NAMES) {
    const match = candidates.find(l => l.displayName.toLowerCase() === name);
    if (match) {
      logger.info({ listName: match.displayName, listId: match.id }, "KB list discovered by name");
      return match.id;
    }
  }

  // Never fall back to arbitrary or system SharePoint lists (such as
  // "Content and Structure Reports"), which lack KB columns and reject writes.
  throw new Error(`No dedicated Knowledge Base list found on SharePoint site ${siteId}`);
}

interface SpFields {
  Title?: string;          // caseTitle
  CaseId?: string;
  CockpitId?: string;      // our own id
  RootCause?: string;
  Category?: string;
  Summary?: string;
  Steps?: string;          // JSON
  Created?: string;        // ISO date from SP
}

interface SpItem {
  id: string;
  fields: SpFields;
}

function spItemToArticle(item: SpItem): KBArticle {
  let steps: KBArticle["steps"] = [];
  try {
    if (item.fields.Steps) steps = JSON.parse(item.fields.Steps) as KBArticle["steps"];
  } catch {
    // malformed JSON — keep empty
  }
  return {
    id: item.fields.CockpitId ?? `sp-${item.id}`,
    caseId: item.fields.CaseId ?? "",
    caseTitle: item.fields.Title ?? "",
    rootCause: item.fields.RootCause ?? "",
    category: item.fields.Category ?? "",
    summary: item.fields.Summary ?? "",
    steps,
    createdAt: item.fields.Created
      ? new Date(item.fields.Created).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })
      : new Date().toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
  };
}

export class GraphSharePointProvider implements KbProvider {
  readonly source = "graph" as const;

  /** Lazily-resolved promise so site+list discovery runs once on first use. */
  private resolvedIds: Promise<{ siteId: string; listId: string }> | null = null;

  /**
   * @param hostname   SharePoint hostname, e.g. "contoso.sharepoint.com"
   * @param sitePath   Site-relative path, e.g. "/sites/TechDesk"
   * @param preResolvedIds  Optional pre-resolved IDs to skip network discovery
   *                        (useful in tests to avoid real HTTP round-trips).
   */
  constructor(
    private readonly hostname: string,
    private readonly sitePath: string,
    preResolvedIds?: { siteId: string; listId: string },
  ) {
    if (preResolvedIds) {
      this.resolvedIds = Promise.resolve(preResolvedIds);
    }
  }

  private resolveIds(): Promise<{ siteId: string; listId: string }> {
    if (!this.resolvedIds) {
      this.resolvedIds = resolveSiteId(this.hostname, this.sitePath)
        .then(async siteId => {
          const listId = await discoverKbList(siteId);
          logger.info({ siteId, listId }, "SharePoint KB site and list resolved");
          return { siteId, listId };
        })
        .catch(err => {
          // Clear so the next request retries rather than caching the failure.
          this.resolvedIds = null;
          throw err;
        });
    }
    return this.resolvedIds;
  }

  private async fetchItems(): Promise<SpItem[]> {
    const { siteId, listId } = await this.resolveIds();
    const token = await getGraphToken();
    if (!token) throw new Error("Graph token unavailable");

    const allItems: SpItem[] = [];
    let nextUrl: string | undefined =
      `${GRAPH_BASE}/sites/${siteId}/lists/${listId}/items?$expand=fields&$top=200`;

    // Follow @odata.nextLink until all pages are consumed (bounded at 50 pages
    // ≈ 10 000 items to guard against infinite loops on malformed responses).
    const PAGE_LIMIT = 50;
    let page = 0;

    while (nextUrl && page < PAGE_LIMIT) {
      const res = await fetch(nextUrl, {
        headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      });
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        throw new Error(`SharePoint list fetch failed (${res.status}): ${text}`);
      }
      const data = (await res.json()) as { value: SpItem[]; "@odata.nextLink"?: string };
      allItems.push(...(data.value ?? []));
      nextUrl = data["@odata.nextLink"];
      page++;
    }

    return allItems;
  }

  async listArticles(): Promise<KBArticle[]> {
    const items = await this.fetchItems();
    return items.map(spItemToArticle);
  }

  async getArticle(id: string): Promise<KBArticle | null> {
    // Try exact SP item ID first for sp- prefixed IDs, otherwise list-scan.
    const articles = await this.listArticles();
    return articles.find(a => a.id === id) ?? null;
  }

  async getDocumentFile(id: string): Promise<KbDocumentFile | null> {
    if (!id.startsWith("doc-") || id.length <= 4) return null;
    const documentId = id.slice(4);
    const { siteId } = await this.resolveIds();
    const token = await getGraphToken();
    if (!token) throw new Error("Graph token unavailable");

    const itemUrl =
      `${GRAPH_BASE}/sites/${siteId}/drive/items/${encodeURIComponent(documentId)}` +
      "?$select=id,name,size,file";
    const metadataResponse = await fetch(itemUrl, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
    });
    if (metadataResponse.status === 404) return null;
    if (!metadataResponse.ok) {
      throw new Error(`SharePoint document metadata fetch failed (${metadataResponse.status})`);
    }
    const metadata = await metadataResponse.json() as {
      id?: string;
      name?: string;
      size?: number;
      file?: { mimeType?: string };
    };
    if (!metadata.file || !metadata.name) return null;

    const contentResponse = await fetch(`${itemUrl.split("?")[0]}/content`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (contentResponse.status === 404) return null;
    if (!contentResponse.ok) {
      throw new Error(`SharePoint document content fetch failed (${contentResponse.status})`);
    }
    const content = Buffer.from(await contentResponse.arrayBuffer());
    return {
      id,
      name: metadata.name,
      contentType: metadata.file.mimeType
        || contentResponse.headers.get("content-type")
        || "application/octet-stream",
      sizeBytes: typeof metadata.size === "number" ? metadata.size : content.byteLength,
      content,
    };
  }

  async saveArticle(input: KBArticleInput): Promise<KBArticle> {
    const { siteId, listId } = await this.resolveIds();
    const token = await getGraphToken();
    if (!token) throw new Error("Graph token unavailable");

    const cockpitId = `kb-${Date.now()}`;
    const body = {
      fields: {
        Title: input.caseTitle,
        CaseId: input.caseId,
        CockpitId: cockpitId,
        RootCause: input.rootCause,
        Category: input.category,
        Summary: input.summary,
        Steps: JSON.stringify(input.steps),
      },
    };

    const url = `${GRAPH_BASE}/sites/${siteId}/lists/${listId}/items`;
    const res = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(`SharePoint item create failed (${res.status}): ${text}`);
    }
    const item = (await res.json()) as SpItem;
    return spItemToArticle(item);
  }

  async searchArticles(query: string): Promise<KBArticle[]> {
    const q = query.toLowerCase().trim();

    // Fetch list articles and drive documents in parallel for speed.
    const [listArticles, docArticles] = await Promise.all([
      this.listArticles(),
      q ? this.searchDocuments(q) : Promise.resolve([] as KBArticle[]),
    ]);

    const listResults = q ? listArticles.filter(a => articleMatchesQuery(a, q)) : listArticles;

    // Deduplicate: prefer list article if the same title appears in both.
    const listTitles = new Set(listResults.map(a => a.caseTitle.toLowerCase()));
    const uniqueDocs = docArticles.filter(d => !listTitles.has(d.caseTitle.toLowerCase()));

    return [...listResults, ...uniqueDocs];
  }

  /**
   * Searches the site's default document library for files matching the query
   * and returns them mapped to the KBArticle shape so the KB panel can render
   * them without a schema change.
   */
  private async searchDocuments(q: string): Promise<KBArticle[]> {
    try {
      const { siteId } = await this.resolveIds();
      const token = await getGraphToken();
      if (!token) return [];

      // Drive root search returns files + folders; we keep only files.
      const encoded = encodeURIComponent(q);
      const url =
        `${GRAPH_BASE}/sites/${siteId}/drive/root/search(q='${encoded}')` +
        `?$select=id,name,webUrl,createdDateTime,description,file&$top=20`;

      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      });

      if (!res.ok) {
        logger.warn({ status: res.status, q }, "SharePoint drive search failed — skipping documents");
        return [];
      }

      const data = (await res.json()) as {
        value?: Array<{
          id: string;
          name?: string;
          webUrl?: string;
          createdDateTime?: string;
          description?: string;
          file?: object; // present only for files, absent for folders
        }>;
      };

      return (data.value ?? [])
        .filter(item => item.file !== undefined) // files only
        .map(item => ({
          id: `doc-${item.id}`,
          caseId: "",
          caseTitle: item.name ?? "Untitled document",
          rootCause: "Document",
          category: "Document",
          summary: item.description || `SharePoint document — click to open in SharePoint.`,
          steps: item.webUrl
            ? [{ id: "s1", text: `Open document: ${item.webUrl}` }]
            : [],
          createdAt: item.createdDateTime
            ? new Date(item.createdDateTime).toLocaleDateString("en-US", {
                month: "short",
                day: "numeric",
                year: "numeric",
              })
            : new Date().toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
        }));
    } catch (err) {
      logger.warn({ err, q }, "SharePoint document search error — skipping");
      return [];
    }
  }
}

// ---------------------------------------------------------------------------
// Azure PostgreSQL Knowledge Base provider (with optional SharePoint Documents
// library search for reference manuals and SOPs)
// ---------------------------------------------------------------------------

interface KbArticleRow {
  id: string;
  case_id: string;
  case_title: string;
  root_cause: string;
  category: string;
  summary: string;
  steps: unknown;
  created_by: string;
  created_at: string | Date;
}

function formatCreatedAt(value: string | Date | undefined): string {
  const date = value instanceof Date ? value : value ? new Date(value) : new Date();
  if (Number.isNaN(date.getTime())) {
    return new Date().toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  }
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

function parseSteps(raw: unknown): KBArticle["steps"] {
  if (Array.isArray(raw)) {
    return raw.flatMap((entry, idx) => {
      if (entry && typeof entry === "object" && typeof (entry as { text?: unknown }).text === "string") {
        const item = entry as { id?: unknown; text: string };
        return [{ id: typeof item.id === "string" && item.id ? item.id : `s${idx + 1}`, text: item.text }];
      }
      return [];
    });
  }
  if (typeof raw === "string") {
    try {
      return parseSteps(JSON.parse(raw));
    } catch {
      return [];
    }
  }
  return [];
}

function pgRowToArticle(row: KbArticleRow): KBArticle {
  return {
    id: row.id,
    caseId: row.case_id ?? "",
    caseTitle: row.case_title ?? "",
    rootCause: row.root_cause ?? "",
    category: row.category ?? "",
    summary: row.summary ?? "",
    steps: parseSteps(row.steps),
    createdAt: formatCreatedAt(row.created_at),
  };
}

export class PostgresKbProvider implements KbProvider {
  readonly source = "postgres" as const;
  readonly hasSharePointDocuments: boolean;

  private readonly sharePoint?: { hostname: string; sitePath: string };
  private resolvedSiteId: Promise<string> | null = null;

  constructor(options?: { sharePoint?: { hostname: string; sitePath: string } }) {
    this.sharePoint = options?.sharePoint;
    this.hasSharePointDocuments = Boolean(options?.sharePoint);
  }

  private getPool() {
    const pool = getD365CrmPool();
    if (!pool) {
      throw new Error("Azure PostgreSQL database is unavailable for Knowledge Base operations");
    }
    return pool;
  }

  private resolveSharePointSiteId(): Promise<string> {
    if (!this.sharePoint) {
      return Promise.reject(new Error("SharePoint Documents library is not configured"));
    }
    if (!this.resolvedSiteId) {
      this.resolvedSiteId = resolveSiteId(this.sharePoint.hostname, this.sharePoint.sitePath).catch(err => {
        this.resolvedSiteId = null;
        throw err;
      });
    }
    return this.resolvedSiteId;
  }

  async listArticles(): Promise<KBArticle[]> {
    const pool = this.getPool();
    const result = await pool.query<KbArticleRow>(
      `SELECT id, case_id, case_title, root_cause, category, summary, steps, created_by, created_at
       FROM crm.techdesk_kb_articles
       ORDER BY created_at DESC`,
    );
    return result.rows.map(pgRowToArticle);
  }

  async getArticle(id: string): Promise<KBArticle | null> {
    const pool = this.getPool();
    const result = await pool.query<KbArticleRow>(
      `SELECT id, case_id, case_title, root_cause, category, summary, steps, created_by, created_at
       FROM crm.techdesk_kb_articles
       WHERE id = $1
       LIMIT 1`,
      [id],
    );
    return result.rows[0] ? pgRowToArticle(result.rows[0]) : null;
  }

  async saveArticle(input: KBArticleInput, createdBy = ""): Promise<KBArticle> {
    const pool = this.getPool();
    const id = `kb-${randomUUID().slice(0, 8)}`;
    const result = await pool.query<KbArticleRow>(
      `INSERT INTO crm.techdesk_kb_articles
         (id, case_id, case_title, root_cause, category, summary, steps, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8)
       RETURNING id, case_id, case_title, root_cause, category, summary, steps, created_by, created_at`,
      [
        id,
        input.caseId,
        input.caseTitle,
        input.rootCause,
        input.category,
        input.summary,
        JSON.stringify(input.steps),
        createdBy,
      ],
    );
    return pgRowToArticle(result.rows[0]);
  }

  async searchArticles(query: string): Promise<KBArticle[]> {
    const q = query.toLowerCase().trim();
    const [pgArticles, docArticles] = await Promise.all([
      this.listArticles(),
      q && this.sharePoint ? this.searchSharePointDocuments(q) : Promise.resolve([] as KBArticle[]),
    ]);

    const pgResults = q ? pgArticles.filter(a => articleMatchesQuery(a, q)) : pgArticles;
    const pgTitles = new Set(pgResults.map(a => a.caseTitle.toLowerCase()));
    const uniqueDocs = docArticles.filter(d => !pgTitles.has(d.caseTitle.toLowerCase()));
    return [...pgResults, ...uniqueDocs];
  }

  async getDocumentFile(id: string): Promise<KbDocumentFile | null> {
    if (id.startsWith("doc-") && id.length > 4 && this.sharePoint) {
      const documentId = id.slice(4);
      const siteId = await this.resolveSharePointSiteId();
      const token = await getGraphToken();
      if (!token) throw new Error("Graph token unavailable");

      const itemUrl =
        `${GRAPH_BASE}/sites/${siteId}/drive/items/${encodeURIComponent(documentId)}` +
        "?$select=id,name,size,file";
      const metadataResponse = await fetch(itemUrl, {
        headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      });
      if (metadataResponse.status === 404) return null;
      if (!metadataResponse.ok) {
        throw new Error(`SharePoint document metadata fetch failed (${metadataResponse.status})`);
      }
      const metadata = await metadataResponse.json() as {
        id?: string;
        name?: string;
        size?: number;
        file?: { mimeType?: string };
      };
      if (!metadata.file || !metadata.name) return null;

      const contentResponse = await fetch(`${itemUrl.split("?")[0]}/content`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (contentResponse.status === 404) return null;
      if (!contentResponse.ok) {
        throw new Error(`SharePoint document content fetch failed (${contentResponse.status})`);
      }
      const content = Buffer.from(await contentResponse.arrayBuffer());
      return {
        id,
        name: metadata.name,
        contentType: metadata.file.mimeType
          || contentResponse.headers.get("content-type")
          || "application/octet-stream",
        sizeBytes: typeof metadata.size === "number" ? metadata.size : content.byteLength,
        content,
      };
    }

    const pointer = await getFileAttachmentPointerById(id, "kb_article");
    if (!pointer) return null;
    const stored = await fetchCaseFile(pointer.storageKey);
    if (!stored.ok) return null;
    const content = Buffer.from(await stored.arrayBuffer());
    return {
      id: pointer.id,
      name: pointer.originalFilename,
      contentType: pointer.contentType || "application/octet-stream",
      sizeBytes: content.byteLength,
      content,
    };
  }

  private async searchSharePointDocuments(q: string): Promise<KBArticle[]> {
    try {
      const siteId = await this.resolveSharePointSiteId();
      const token = await getGraphToken();
      if (!token) return [];

      const encoded = encodeURIComponent(q);
      const url =
        `${GRAPH_BASE}/sites/${siteId}/drive/root/search(q='${encoded}')` +
        `?$select=id,name,webUrl,createdDateTime,description,file&$top=20`;

      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      });
      if (!res.ok) {
        logger.warn({ status: res.status, q }, "SharePoint drive search failed — skipping documents");
        return [];
      }

      const data = (await res.json()) as {
        value?: Array<{
          id: string;
          name?: string;
          webUrl?: string;
          createdDateTime?: string;
          description?: string;
          file?: object;
        }>;
      };

      return (data.value ?? [])
        .filter(item => item.file !== undefined)
        .map(item => ({
          id: `doc-${item.id}`,
          caseId: "",
          caseTitle: item.name ?? "Untitled document",
          rootCause: "Document",
          category: "Document",
          summary: item.description || "SharePoint document — click to open in SharePoint.",
          steps: item.webUrl ? [{ id: "s1", text: `Open document: ${item.webUrl}` }] : [],
          createdAt: formatCreatedAt(item.createdDateTime),
        }));
    } catch (err) {
      logger.warn({ err, q }, "SharePoint document search error — skipping");
      return [];
    }
  }
}

// ---------------------------------------------------------------------------
// Active provider
// ---------------------------------------------------------------------------

let activeKbProvider: KbProvider = new MockKbProvider();

export function getKbProvider(): KbProvider {
  return activeKbProvider;
}

export function setKbProvider(provider: KbProvider): void {
  activeKbProvider = provider;
}

/**
 * Auto-selects GraphSharePointProvider when all required env vars are present.
 * Falls back to MockKbProvider silently when any are missing.
 */
export function activateGraphSharePointIfConfigured(): void {
  const graphCreds = readGraphCredentials();
  if (!graphCreds.ok) {
    logger.info({ missing: graphCreds.missing }, "Graph credentials absent — using mock KB provider");
    return;
  }

  const kbCreds = readKbCredentials();
  if (!kbCreds.ok) {
    logger.info({ missing: kbCreds.missing }, "SharePoint KB credentials absent — using mock KB provider");
    return;
  }

  activeKbProvider = new GraphSharePointProvider(kbCreds.hostname, kbCreds.sitePath);
  logger.info(
    { hostname: kbCreds.hostname, sitePath: kbCreds.sitePath },
    "Graph SharePoint KB provider activated (site+list will resolve on first request)",
  );
}

/**
 * Activates PostgresKbProvider when Azure PostgreSQL is configured, preserving
 * SharePoint Documents library search for reference manuals/SOPs when Graph +
 * SharePoint credentials are also present. Falls back to GraphSharePointProvider
 * or MockKbProvider otherwise. Called once in app.ts at startup.
 */
export function activateKbProviderIfConfigured(): void {
  if (isAzurePostgresConfigured() || Boolean(process.env["D365CRM_DATABASE_URL"])) {
    const graphCreds = readGraphCredentials();
    const kbCreds = readKbCredentials();
    const sharePoint = graphCreds.ok && kbCreds.ok
      ? { hostname: kbCreds.hostname, sitePath: kbCreds.sitePath }
      : undefined;

    activeKbProvider = new PostgresKbProvider({ sharePoint });
    logger.info(
      { sharePointDocuments: Boolean(sharePoint), sitePath: sharePoint?.sitePath },
      "PostgreSQL Knowledge Base provider activated",
    );
    return;
  }

  activateGraphSharePointIfConfigured();
}
