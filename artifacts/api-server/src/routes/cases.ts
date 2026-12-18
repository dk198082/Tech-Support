import { Router, type IRouter } from "express";
import {
  UpdateCaseBody,
  RecordCaseResolutionBody,
  CreateCaseBody,
  DraftCaseSummaryBody,
  DraftCaseSummaryResponse,
  type AuthUser,
  type EmailMessage,
} from "@workspace/api-zod";
import { getCases, getCase, updateCase, recordResolution, createCaseWithRecords, getCaseLog, addCaseLog, findSimilarCases, markResolutionEmailSent, markResolutionEmailFailed, resolveCaseWithEmailClaim } from "../lib/case-store";
import { getCrmProvider } from "../lib/crm-store";
import { getKbProvider } from "../lib/kb-store";
import { summariseEmail, summariseLatestUpdate } from "../lib/ai-summarizer.js";
import { getD365CrmPool } from "../lib/d365crm-db.js";
import { parseEmailTimestamp, parseCanonicalEmailTimestamp } from "../lib/email-utils.js";
import { getEmailProvider } from "../lib/email-store.js";
import { getSupportMailboxEmail } from "../lib/support-mailbox.js";
import { createHash, timingSafeEqual } from "crypto";
import { getAttachedEmails } from "../lib/email-attach-store.js";
import { resolveLatestUpdateSource } from "../lib/latest-update-source.js";

const router: IRouter = Router();

function buildResolutionEmailPreview(caseId: string, contact: { name?: string; email?: string } | undefined) {
  const fromEmail = getSupportMailboxEmail();
  const toEmail = contact?.email?.trim() || null;
  const toName = contact?.name?.trim() || null;
  const subject = `[${caseId}] Case resolved`;
  const body = `Hello${toName ? ` ${toName}` : ""},\n\nWe have resolved your support case, ${caseId}.\n\nIf you need more help with this issue, please reply to this email.\n\nThank you,\nTechDesk Support`;
  const externalEmail = Boolean(toEmail
    && /^[^\s@,;<>]+@[^\s@,;<>]+\.[A-Za-z]{2,63}$/.test(toEmail)
    && !/(^|@)(tiniusolsen\.com|tiniusolsen\.co\.uk|techdesk\.io)$/i.test(toEmail)
    && toEmail.toLowerCase() !== fromEmail.toLowerCase()
    && !/^(no[-_.]?reply|unknown|fallback|internal)(@|$)/i.test(toEmail));
  const unavailableReason = !toEmail ? "The linked contact has no email address."
    : !externalEmail
      ? "The linked contact email is an internal or fallback address." : undefined;
  const previewToken = unavailableReason ? null
    : createHash("sha256").update(`${caseId}\n${fromEmail}\n${toEmail}\n${toName}\n${subject}\n${body}`).digest("hex");
  return { fromEmail, toEmail, toName, subject, body, previewToken, ...(unavailableReason ? { unavailableReason } : {}) };
}

function tokenMatches(actual: string | null, supplied: string): boolean {
  if (!actual || actual.length !== supplied.length) return false;
  return timingSafeEqual(Buffer.from(actual), Buffer.from(supplied));
}

// Module-level cache for the KB article count used by /stats.
let _kbCache: { count: number; expires: number } | null = null;

function canonicalEmailTimestamp(timestamp: string): string | null {
  const timestampMs = parseCanonicalEmailTimestamp(timestamp);
  return timestampMs === null ? null : new Date(timestampMs).toISOString();
}

function caseLogActor(user: AuthUser | undefined): string {
  const name = [user?.firstName, user?.lastName].filter(Boolean).join(" ").trim();
  return name || user?.email || "Agent";
}

/**
 * Resolve one message from the exact case-email sources served to the cockpit.
 * An email ID is only meaningful within this case-owned collection.
 */
async function findCaseEmail(
  caseId: string,
  emailId: string,
  userEmail?: string,
): Promise<EmailMessage | undefined> {
  return (await listCaseSourceEmails(caseId, userEmail)).find(message => message.id === emailId);
}

async function listCaseSourceEmails(caseId: string, userEmail?: string, requireComplete = false): Promise<EmailMessage[]> {
  const [taggedMessages, attachedMessages] = await Promise.all([
    getEmailProvider().listMessages(caseId, userEmail, undefined, { requireComplete }),
    getAttachedEmails(caseId),
  ]);
  const attachedIds = new Set(attachedMessages.map(message => message.id));
  return [...taggedMessages.filter(message => !attachedIds.has(message.id)), ...attachedMessages];
}

// ---------------------------------------------------------------------------
// GET /cases — list all cases
// ---------------------------------------------------------------------------

router.get("/cases", async (_req, res) => {
  try {
    const cases = await getCases();
    res.json(cases);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to list cases";
    res.status(503).json({ error: message });
  }
});

// ---------------------------------------------------------------------------
// GET /cases/stats — live queue health metrics
// (registered before /:caseId so the literal "stats" is not captured as an ID)
// ---------------------------------------------------------------------------

router.get("/stats", async (_req, res) => {
  try {
    const cases = await getCases();

    // ── 1. Queue counts by status ─────────────────────────────────────────
    const byStatus: Record<string, number> = {};
    for (const c of cases) {
      byStatus[c.status] = (byStatus[c.status] ?? 0) + 1;
    }

    // ── 2. SLA breach candidates ──────────────────────────────────────────
    const SLA_BREACH_THRESHOLD_SECONDS = 3600;
    const CLOSED_STATUS = "Closed";
    const slaBreaches = cases
      .filter(c => c.status !== CLOSED_STATUS && c.slaSecondsRemaining < SLA_BREACH_THRESHOLD_SECONDS)
      .sort((a, b) => a.slaSecondsRemaining - b.slaSecondsRemaining)
      .map(c => ({
        caseId: c.id,
        title: c.title,
        assignedTo: c.assignedTo,
        category: c.category,
        priority: c.priority,
        slaSecondsRemaining: c.slaSecondsRemaining,
      }));

    // ── 3. Per-assignee open case counts ──────────────────────────────────
    const byAssignee: Record<string, number> = {};
    for (const c of cases) {
      if (c.status === CLOSED_STATUS) continue;
      byAssignee[c.assignedTo] = (byAssignee[c.assignedTo] ?? 0) + 1;
    }

    // ── 4. MTTR by category ───────────────────────────────────────────────
    const liveResolved = cases.filter(
      c => c.resolvedInMinutes !== undefined && c.resolvedInMinutes > 0,
    );

    const liveMttrMap = new Map<string, { total: number; count: number }>();
    for (const c of liveResolved) {
      const existing = liveMttrMap.get(c.category);
      if (existing) {
        existing.total += c.resolvedInMinutes!;
        existing.count += 1;
      } else {
        liveMttrMap.set(c.category, { total: c.resolvedInMinutes!, count: 1 });
      }
    }

    // Representative historical averages for categories not yet in live DB.
    const historicalBaseline: Array<{ category: string; avgMinutes: number; caseCount: number }> = [
      { category: "Hardware",                avgMinutes: 312, caseCount: 14 },
      { category: "Authentication",          avgMinutes: 185, caseCount: 9  },
      { category: "Software",                avgMinutes: 240, caseCount: 11 },
      { category: "Network / Infrastructure",avgMinutes: 198, caseCount: 7  },
      { category: "Billing",                 avgMinutes: 150, caseCount: 6  },
      { category: "Firmware",                avgMinutes: 420, caseCount: 5  },
      { category: "Training",                avgMinutes: 90,  caseCount: 8  },
      { category: "Configuration",           avgMinutes: 210, caseCount: 10 },
    ];

    const mttrByCategory: Array<{ category: string; avgMinutes: number; caseCount: number }> = [];
    const seenCategories = new Set<string>();

    for (const [category, { total, count }] of liveMttrMap) {
      seenCategories.add(category);
      const baseline = historicalBaseline.find(h => h.category === category);
      if (baseline) {
        const blendedCount = baseline.caseCount + count;
        const blendedAvg = Math.round(
          (baseline.avgMinutes * baseline.caseCount + total) / blendedCount,
        );
        mttrByCategory.push({ category, avgMinutes: blendedAvg, caseCount: blendedCount });
      } else {
        mttrByCategory.push({ category, avgMinutes: Math.round(total / count), caseCount: count });
      }
    }

    for (const h of historicalBaseline) {
      if (!seenCategories.has(h.category)) {
        mttrByCategory.push({ ...h });
      }
    }

    mttrByCategory.sort((a, b) => b.avgMinutes - a.avgMinutes);

    // ── 5. Overall average MTTR across all categories ─────────────────────
    const overallAvgMttrMinutes =
      mttrByCategory.length === 0
        ? 0
        : Math.round(
            mttrByCategory.reduce((sum, m) => sum + m.avgMinutes * m.caseCount, 0) /
              mttrByCategory.reduce((sum, m) => sum + m.caseCount, 0),
          );

    // ── 6. Average time-to-solution ───────────────────────────────────────
    //
    // Defined as: minutes from createdAt → solutionIdentifiedAt, for every
    // case that has passed through "Solution Identified" (field is non-null).
    // Cases that skipped the stage entirely are excluded from this average.
    //
    // Both timestamps are stored as text in "Mon DD, YYYY HH12:MI AM" format
    // which JavaScript's Date constructor can parse reliably.
    function parseStoredTs(ts: string | undefined): number | null {
      if (!ts) return null;
      const ms = new Date(ts).getTime();
      return Number.isFinite(ms) ? ms : null;
    }

    const withSolution = cases.filter(c => c.solutionIdentifiedAt);
    let avgTimeToSolutionMinutes: number | null = null;
    if (withSolution.length > 0) {
      const deltas: number[] = [];
      for (const c of withSolution) {
        const createdMs = parseStoredTs(c.createdAt);
        const solvedMs = parseStoredTs(c.solutionIdentifiedAt);
        if (createdMs !== null && solvedMs !== null && solvedMs >= createdMs) {
          deltas.push((solvedMs - createdMs) / 60_000);
        }
      }
      if (deltas.length > 0) {
        avgTimeToSolutionMinutes = Math.round(
          deltas.reduce((a, b) => a + b, 0) / deltas.length,
        );
      }
    }
    const solutionIdentifiedCount = withSolution.length;

    // ── 7. Weekly case flow and end-of-week backlog ────────────────────────
    // Anchor the 12-week window to the latest timestamp represented in the
    // case history so imported/historical datasets still produce a useful chart.
    const WEEK_MS = 7 * 24 * 60 * 60 * 1_000;
    const startOfUtcWeek = (timestamp: number): number => {
      const date = new Date(timestamp);
      const day = date.getUTCDay();
      return Date.UTC(
        date.getUTCFullYear(),
        date.getUTCMonth(),
        date.getUTCDate() - ((day + 6) % 7),
      );
    };
    const datedCases = cases.map(c => ({
      createdMs: parseStoredTs(c.createdAt),
      resolvedMs: parseStoredTs(c.resolvedAt),
    }));
    const representedTimestamps = datedCases.flatMap(c =>
      [c.createdMs, c.resolvedMs].filter((value): value is number => value !== null),
    );
    const latestRepresentedMs = representedTimestamps.length > 0
      ? Math.max(...representedTimestamps)
      : Date.now();
    const latestWeekStartMs = startOfUtcWeek(latestRepresentedMs);
    const firstWeekStartMs = latestWeekStartMs - 11 * WEEK_MS;
    const weeklyCaseVolume = Array.from({ length: 12 }, (_, index) => {
      const weekStartMs = firstWeekStartMs + index * WEEK_MS;
      const weekEndMs = weekStartMs + WEEK_MS;
      return {
        weekStart: new Date(weekStartMs).toISOString(),
        opened: datedCases.filter(c =>
          c.createdMs !== null && c.createdMs >= weekStartMs && c.createdMs < weekEndMs,
        ).length,
        closed: datedCases.filter(c =>
          c.resolvedMs !== null && c.resolvedMs >= weekStartMs && c.resolvedMs < weekEndMs,
        ).length,
        openBacklog: datedCases.filter(c =>
          c.createdMs !== null &&
          c.createdMs < weekEndMs &&
          (c.resolvedMs === null || c.resolvedMs >= weekEndMs),
        ).length,
      };
    });

    // ── 8. SLA performance breakdown ──────────────────────────────────────
    //
    // Classifies every case as met / breached / running for each of the two
    // timestamped SLAs (Solution Identified + Resolution).  First Response is
    // excluded because no first-response timestamp is stored.
    //
    // Targets mirror sla-config.ts in the cockpit (seconds):
    const SLA_S: Record<string, { solutionId: number; resolution: number }> = {
      CRITICAL: { solutionId:  7 * 24 * 3_600, resolution: 14 * 24 * 3_600 },
      HIGH:     { solutionId: 14 * 24 * 3_600, resolution: 28 * 24 * 3_600 },
      MEDIUM:   { solutionId: 21 * 24 * 3_600, resolution: 42 * 24 * 3_600 },
      LOW:      { solutionId: 28 * 24 * 3_600, resolution: 56 * 24 * 3_600 },
    };
    type Bucket = { met: number; breached: number; running: number };
    const mkBucket = (): Bucket => ({ met: 0, breached: 0, running: 0 });
    const PRIOS = ["CRITICAL", "HIGH", "MEDIUM", "LOW"] as const;
    const siPerf: Record<string, Bucket>  = Object.fromEntries(PRIOS.map(p => [p, mkBucket()]));
    const resPerf: Record<string, Bucket> = Object.fromEntries(PRIOS.map(p => [p, mkBucket()]));
    const nowMs = Date.now();

    for (const c of cases) {
      const prio = SLA_S[c.priority] ? c.priority : "MEDIUM";
      const targets = SLA_S[prio];
      const createdMs = parseStoredTs(c.createdAt);
      if (!createdMs) continue;

      // Solution Identified SLA
      const siMs = parseStoredTs(c.solutionIdentifiedAt);
      if (siMs !== null) {
        (siMs - createdMs <= targets.solutionId * 1_000 ? siPerf[prio].met++ : siPerf[prio].breached++);
      } else if (c.status === "Closed") {
        siPerf[prio].breached++; // closed without identifying solution → missed
      } else if (createdMs + targets.solutionId * 1_000 <= nowMs) {
        siPerf[prio].breached++; // deadline passed, still open
      } else {
        siPerf[prio].running++;
      }

      // Resolution SLA
      const resMs = parseStoredTs(c.resolvedAt);
      if (resMs !== null) {
        (resMs - createdMs <= targets.resolution * 1_000 ? resPerf[prio].met++ : resPerf[prio].breached++);
      } else if (c.status === "Closed") {
        resPerf[prio].met++; // closed without resolvedAt → assume met
      } else if (createdMs + targets.resolution * 1_000 <= nowMs) {
        resPerf[prio].breached++;
      } else {
        resPerf[prio].running++;
      }
    }

    const sumBuckets = (map: Record<string, Bucket>): Bucket =>
      PRIOS.reduce((a, p) => ({ met: a.met + map[p].met, breached: a.breached + map[p].breached, running: a.running + map[p].running }), mkBucket());

    const slaPerformance = {
      solutionId: { total: sumBuckets(siPerf),  byPriority: siPerf  },
      resolution:  { total: sumBuckets(resPerf), byPriority: resPerf },
    };

    // ── 9. KB articles created this week ─────────────────────────────────
    const kbProvider = getKbProvider();
    let kbArticlesThisWeek: number;
    const now = Date.now();
    if (_kbCache && _kbCache.expires > now) {
      kbArticlesThisWeek = _kbCache.count;
    } else {
      const allArticles = await kbProvider.listArticles();
      const weekStartMs = now - 7 * 24 * 60 * 60 * 1000;
      kbArticlesThisWeek = allArticles.filter(a => {
        try { return new Date(a.createdAt).getTime() >= weekStartMs; } catch { return false; }
      }).length;
      _kbCache = { count: kbArticlesThisWeek, expires: now + 60_000 };
    }

    res.json({
      byStatus,
      slaBreaches,
      byAssignee,
      mttrByCategory,
      kbArticlesThisWeek,
      overallAvgMttrMinutes,
      avgTimeToSolutionMinutes,
      solutionIdentifiedCount,
      weeklyCaseVolume,
      slaPerformance,
      lastUpdated: new Date().toISOString(),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "stats computation failed";
    res.status(500).json({ error: message });
  }
});

// ---------------------------------------------------------------------------
// POST /cases — create a new case manually
// ---------------------------------------------------------------------------

router.post("/cases", async (req, res) => {
  const parsed = CreateCaseBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  try {
    if (parsed.data.newContact && parsed.data.newContact.accountId !== parsed.data.accountId) {
      res.status(400).json({ error: "New contact must belong to the selected account" });
      return;
    }
    if (parsed.data.newAsset && parsed.data.newAsset.accountId !== parsed.data.accountId) {
      res.status(400).json({ error: "New asset must belong to the selected account" });
      return;
    }
    const created = await createCaseWithRecords({
      ...parsed.data,
      contactId: parsed.data.contactId ?? null,
      description: parsed.data.description ?? "",
      priority: parsed.data.priority ?? "MEDIUM",
      category: parsed.data.category ?? "Other",
    });
    res.status(201).json({
      caseId: created.case.id,
      title: created.case.title,
      accountId: created.case.accountId,
      contactId: created.case.contactId,
      assetId: created.case.assetId,
      priority: created.case.priority,
      category: created.case.category,
      description: parsed.data.description ?? "",
      aiSummary: parsed.data.aiSummary ?? "",
      owner: created.case.owner,
      assignedTo: created.case.assignedTo,
      contact: created.contact,
      asset: created.asset,
    });
    if (created.contact || created.asset) {
      void getCrmProvider()?.forceRefresh?.().catch(err => {
        req.log.warn({ err }, "CRM cache refresh after atomic case creation failed");
      });
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to create case";
    res.status(503).json({ error: message });
  }
});

router.post("/cases/draft-summary", async (req, res) => {
  const parsed = DraftCaseSummaryBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Enter a case title and summary notes before drafting with AI." });
    return;
  }
  try {
    const result = await summariseEmail({
      subject: parsed.data.title,
      bodyText: parsed.data.notes,
    });
    if (!result.prose) {
      res.status(503).json({ error: "AI summary generation is unavailable. Your existing summary was not changed." });
      return;
    }
    res.json(DraftCaseSummaryResponse.parse({ summary: result.prose }));
  } catch (err) {
    req.log.warn({ err }, "New case AI summary generation failed");
    res.status(503).json({ error: "AI summary generation failed. Your existing summary was not changed." });
  }
});

// ---------------------------------------------------------------------------
// GET /cases/suggest — similar cases with Teams chat summaries
// (must be registered BEFORE /:caseId so "suggest" is not treated as an ID)
// ---------------------------------------------------------------------------

router.get("/cases/suggest", async (req, res) => {
  const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
  const category = typeof req.query.category === "string" ? req.query.category : undefined;
  if (!q || q.length < 3) {
    res.json([]);
    return;
  }
  try {
    const suggestions = await findSimilarCases(q, category);
    res.json(suggestions);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to find similar cases";
    res.status(503).json({ error: message });
  }
});

router.get("/cases/:caseId/resolution-email-preview", async (req, res) => {
  try {
    const found = await getCase(req.params.caseId);
    if (!found) {
      res.status(404).json({ error: `Case ${req.params.caseId} not found` });
      return;
    }
    const provider = getCrmProvider();
    const contact = found.contactId && provider
      ? provider.listContacts().find(candidate => candidate.id === found.contactId)
      : undefined;
    res.json(buildResolutionEmailPreview(found.id, contact));
  } catch (err) {
    res.status(503).json({ error: err instanceof Error ? err.message : "Unable to build email preview" });
  }
});

// ---------------------------------------------------------------------------
// GET /cases/:caseId — fetch a single case
// ---------------------------------------------------------------------------

router.get("/cases/:caseId/latest-update-source", async (req, res) => {
  try {
    const found = await getCase(req.params.caseId);
    if (!found) {
      res.status(404).json({ error: "Case not found" });
      return;
    }
    if (!found.latestUpdate?.trim() || !found.latestUpdateEmailId || !found.latestUpdateEmailAt) {
      res.json({ status: "missing", latestUpdate: found.latestUpdate ?? "" });
      return;
    }
    try {
      const messages = await listCaseSourceEmails(req.params.caseId, (req.user as AuthUser | undefined)?.email ?? undefined, true);
      res.json(resolveLatestUpdateSource(found, messages));
    } catch (err) {
      req.log.warn({ err, caseId: req.params.caseId }, "Latest Update source unavailable");
      res.json({ status: "unavailable", latestUpdate: found.latestUpdate });
    }
  } catch {
    res.status(503).json({ error: "Case temporarily unavailable" });
  }
});

router.get("/cases/:caseId", async (req, res) => {
  try {
    const found = await getCase(req.params.caseId);
    if (!found) {
      res.status(404).json({ error: `Case ${req.params.caseId} not found` });
      return;
    }
    res.json(found);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to fetch case";
    res.status(503).json({ error: message });
  }
});

// ---------------------------------------------------------------------------
// PATCH /cases/:caseId — update case fields
// ---------------------------------------------------------------------------

router.patch("/cases/:caseId", async (req, res) => {
  const parsed = UpdateCaseBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  try {
    const updated = await updateCase(req.params.caseId, parsed.data);
    if (!updated) {
      res.status(404).json({ error: `Case ${req.params.caseId} not found` });
      return;
    }
    if (parsed.data.aiSummary !== undefined) {
      await addCaseLog(req.params.caseId, {
        type: "system",
        actor: caseLogActor(req.user as AuthUser | undefined),
        timestamp: new Date().toISOString(),
        description: "Case Summary updated.",
      });
    }
    res.json({
      caseId: updated.id,
      accountId: updated.accountId,
      contactId: updated.contactId,
      assetId: updated.assetId,
      priority: updated.priority,
      status: updated.status,
      category: updated.category,
      owner: updated.owner,
      assignedTo: updated.assignedTo,
      nextActionBy: updated.nextActionBy,
      aiSummary: updated.aiSummary,
      latestUpdate: updated.latestUpdate,
      latestUpdateIsManual: updated.latestUpdateIsManual,
      latestUpdateEmailId: updated.latestUpdateEmailId,
      latestUpdateEmailAt: updated.latestUpdateEmailAt,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to update case";
    res.status(503).json({ error: message });
  }
});

// ---------------------------------------------------------------------------
// POST /cases/:caseId/resolve — record resolution with MTTR
// ---------------------------------------------------------------------------

router.post("/cases/:caseId/resolve", async (req, res) => {
  const parsed = RecordCaseResolutionBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  try {
    const existing = await getCase(req.params.caseId);
    if (!existing) {
      res.status(404).json({ error: `Case ${req.params.caseId} not found` });
      return;
    }
    if (existing.status === "Closed") {
      res.status(409).json({ error: "closed" });
      return;
    }
    const wantsEmail = parsed.data.confirmedResolution?.sendEmail === true;
    let emailPreview: ReturnType<typeof buildResolutionEmailPreview> | undefined;
    if (wantsEmail) {
      const provider = getCrmProvider();
      const contact = existing.contactId && provider
        ? provider.listContacts().find(candidate => candidate.id === existing.contactId)
        : undefined;
      emailPreview = buildResolutionEmailPreview(existing.id, contact);
      const ack = parsed.data.resolutionEmailAcknowledgment;
      if (!ack?.acknowledged || !emailPreview.previewToken || !tokenMatches(emailPreview.previewToken, ack.previewToken)) {
        res.status(400).json({ error: "A valid acknowledged resolution email preview is required." });
        return;
      }
    }
    let acquiredEmailClaim = false;
    let updated;
    if (wantsEmail && emailPreview?.previewToken && parsed.data.confirmedResolution) {
      const claimed = await resolveCaseWithEmailClaim(req.params.caseId, {
        category: parsed.data.category,
        resolvedInMinutes: parsed.data.resolvedInMinutes,
        confirmedResolution: parsed.data.confirmedResolution,
        resolutionEmailHash: emailPreview.previewToken,
      });
      updated = claimed?.case ?? null;
      acquiredEmailClaim = claimed?.acquired === true;
    } else {
      updated = await recordResolution(req.params.caseId, {
        category: parsed.data.category,
        resolvedInMinutes: parsed.data.resolvedInMinutes,
        ...(parsed.data.confirmedResolution ? { confirmedResolution: parsed.data.confirmedResolution } : {}),
      });
    }
    if (!updated) {
      res.status(409).json({ error: "closed" });
      return;
    }
    if (!wantsEmail && updated.resolutionEmailStatus) {
      res.status(409).json({ error: "resolution_email_in_flight" });
      return;
    }
    let delivery: "sent" | "already_sent" | "failed" | "unknown" | "not_requested" = "not_requested";
    let deliveryError: string | undefined;
    if (wantsEmail && emailPreview?.previewToken) {
      if (!acquiredEmailClaim) {
        delivery = updated.resolutionEmailStatus === "sent"
          ? "already_sent"
          : updated.resolutionEmailStatus === "failed" ? "failed" : "unknown";
        deliveryError = updated.resolutionEmailError ?? undefined;
      } else {
      const persistedStatus = updated.resolutionEmailStatus;
      if (persistedStatus === "sent" || persistedStatus === "unknown") {
        delivery = persistedStatus;
      } else if (persistedStatus !== "claimed") {
        delivery = "failed";
        deliveryError = updated.resolutionEmailError ?? "Email delivery previously failed";
      } else {
        try {
          await getEmailProvider().sendMessage(updated.id, {
            senderEmail: getSupportMailboxEmail(),
            toEmail: emailPreview.toEmail!,
            subject: emailPreview.subject,
            body: emailPreview.body,
          });
          try {
            const markedSent = await markResolutionEmailSent(updated.id, emailPreview.previewToken);
            delivery = markedSent ? "sent" : "unknown";
            if (!markedSent) deliveryError = "Email was sent but durable delivery confirmation failed";
          } catch (err) {
            // Graph accepted the message, but durable confirmation failed. Keep
            // the claim unresolved so a retry can never send a duplicate.
            delivery = "unknown";
            deliveryError = err instanceof Error ? err.message : "Could not record email delivery";
          }
        } catch (err) {
          deliveryError = err instanceof Error ? err.message : "Email delivery failed";
          // A transport interruption is ambiguous (the provider may have accepted
          // the message); explicit provider rejections are safe to retry.
          const message = err instanceof Error ? err.message : "";
          const statusMatch = message.match(/\((\d{3})\)/);
          const status = statusMatch ? Number(statusMatch[1]) : null;
          const unknown = status === null || status === 429 || status >= 500
            || /fetch failed|network|timeout|timed out|ECONNRESET|ETIMEDOUT/i.test(message);
          await markResolutionEmailFailed(updated.id, emailPreview.previewToken, deliveryError, unknown);
          delivery = unknown ? "unknown" : "failed";
        }
      }
      }
    }
    res.json({ caseId: updated.id, resolvedAt: updated.resolvedAt ?? new Date().toISOString(), delivery, ...(deliveryError ? { deliveryError } : {}) });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to record resolution";
    res.status(503).json({ error: message });
  }
});

// ---------------------------------------------------------------------------
// GET /cases/:caseId/log — case activity log
// ---------------------------------------------------------------------------

router.get("/cases/:caseId/log", async (req, res) => {
  try {
    const entries = await getCaseLog(req.params.caseId);
    res.json(entries);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to fetch case log";
    res.status(503).json({ error: message });
  }
});

// ---------------------------------------------------------------------------
// POST /cases/:caseId/summarise-latest — LLM-summarise the latest email and
// persist to latest_update column.  Called fire-and-forget from the cockpit
// when the email thread changes.
// ---------------------------------------------------------------------------

router.post("/cases/:caseId/summarise-latest", async (req, res) => {
  const { subject, body, emailId, emailTimestamp } = req.body as {
    subject?: string;
    body?: string;
    emailId?: string;
    emailTimestamp?: string;
  };
  if (typeof subject !== "string" || typeof body !== "string") {
    res.status(400).json({ error: "subject and body are required strings" });
    return;
  }

  try {
    let sourceEmailId: string | null = null;
    let sourceEmailAt: string | null = null;
    const hasSourceMetadata = emailId !== undefined || emailTimestamp !== undefined;
    if (hasSourceMetadata) {
      if (typeof emailId !== "string" || !emailId.trim()) {
        res.status(400).json({ error: "emailId is required when emailTimestamp is supplied" });
        return;
      }
      if (emailTimestamp !== undefined && (typeof emailTimestamp !== "string" || !emailTimestamp.trim())) {
        res.status(400).json({ error: "emailTimestamp must be a non-empty string when supplied" });
        return;
      }

      const userEmail = (req.user as AuthUser | undefined)?.email ?? undefined;
      const sourceEmail = await findCaseEmail(req.params.caseId, emailId, userEmail);
      if (!sourceEmail) {
        res.status(400).json({ error: "emailId does not belong to this case" });
        return;
      }

      sourceEmailAt = canonicalEmailTimestamp(sourceEmail.timestamp);
      if (!sourceEmailAt) {
        res.status(400).json({ error: "The case email has no valid timestamp" });
        return;
      }
      if (
        typeof emailTimestamp === "string"
        && canonicalEmailTimestamp(emailTimestamp) !== sourceEmailAt
      ) {
        res.status(400).json({ error: "emailTimestamp does not match the case email" });
        return;
      }
      sourceEmailId = sourceEmail.id;
    }

    const latestUpdate = await summariseLatestUpdate({ subject, bodyText: body });
    if (!latestUpdate) {
      res.status(503).json({ error: "AI provider not configured or summarisation failed" });
      return;
    }

    const pool = getD365CrmPool();
    if (!pool) {
      res.status(503).json({ error: "Database unavailable" });
      return;
    }

    let appliedLatestUpdate: string | null = null;
    const client = await pool.connect();
    try {
      const result = await client.query<{ latest_update: string }>(
        `UPDATE crm.techdesk_case
         SET latest_update = $1,
             latest_update_is_manual = FALSE,
             latest_update_email_id = $2,
             latest_update_email_at = $3
         WHERE id = $4
           AND (
             COALESCE(latest_update_is_manual, FALSE) = FALSE
             OR (
               latest_update_email_id IS DISTINCT FROM $2
               AND $3::text IS NOT NULL
               AND latest_update_email_at IS NOT NULL
               AND latest_update_email_at < $3
             )
           )
         RETURNING latest_update`,
        [latestUpdate, sourceEmailId, sourceEmailAt, req.params.caseId],
      );
      if (result.rows[0]) {
        appliedLatestUpdate = result.rows[0].latest_update;
      }
    } finally {
      client.release();
    }
    if (appliedLatestUpdate !== null) {
      res.json({ latestUpdate: appliedLatestUpdate, applied: true });
      return;
    }

    const existing = await getCase(req.params.caseId);
    if (!existing) {
      res.status(404).json({ error: "Case not found" });
      return;
    }
    res.json({ latestUpdate: existing.latestUpdate ?? "", applied: false });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Summarisation failed";
    res.status(500).json({ error: message });
  }
});

// ---------------------------------------------------------------------------
// POST /cases/:caseId/log — persist a log entry (Teams chats, notes, etc.)
// ---------------------------------------------------------------------------

router.post("/cases/:caseId/log", async (req, res) => {
  const { type, actor, timestamp, description } = req.body as {
    type?: string; actor?: string; timestamp?: string; description?: string;
  };
  if (!type || !actor || !timestamp || !description) {
    res.status(400).json({ error: "type, actor, timestamp and description are required" });
    return;
  }
  try {
    const entry = await addCaseLog(req.params.caseId, { type, actor, timestamp, description });
    res.json(entry);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to add log entry";
    res.status(503).json({ error: message });
  }
});

export default router;
