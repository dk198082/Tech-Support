import { describe, expect, it, vi, beforeEach } from "vitest";
import { emailLinkIdentities } from "./email-link-candidates.js";
import { getEmailLinkAnchors, upsertAttachment, __resetStoreForTests, type EmailLinkAnchor } from "./email-attach-store.js";
import { matchCaseEmail } from "./case-email-links.js";
import { subjectCaseIds } from "./email-subject.js";
import pg from "pg";
import { existsSync, readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { EMAIL_LINK_CANDIDATES_SQL } from "./email-link-candidates.js";

vi.mock("./d365crm-db.js", () => ({ getD365CrmPool: () => null }));
const mailbox = "support@example.test";
const anchor = (caseId: string, id: string, snapshot = {}, owner = mailbox): EmailLinkAnchor => ({
  caseId, graphMessageId: id, mailboxEmail: owner,
  snapshot: { id: `snapshot-${id}`, fromEmail: "customer@example.test", ...snapshot },
});

// Explicit local-only fixture. Never reads connection strings or application DBs.
// See docs/email-link-candidates.md for starting this disposable cluster.
describe.skipIf(!existsSync("/tmp/techdesk-email-link-bench/.s.PGSQL.55439"))("isolated PostgreSQL parity and plans", () => {
  it("matches the old query and uses selective indexes on growing history", async () => {
    const client = new pg.Client({ host: "/tmp/techdesk-email-link-bench", port: 55439, database: "postgres", user: "runner" });
    await client.connect();
    let ownsSchema = false;
    try {
      await client.query("CREATE SCHEMA crm");
      ownsSchema = true;
      await client.query(`
        CREATE TABLE crm.techdesk_case_email_attachments (
          id text PRIMARY KEY, case_id text NOT NULL, graph_message_id text NOT NULL,
          mailbox_email text NOT NULL, message_snapshot jsonb,
          UNIQUE(case_id, graph_message_id)
        )`);
      const proposed = readFileSync(new URL("../scripts/email-link-indexes.proposed.sql", import.meta.url), "utf8");
      // CONCURRENTLY is deliberately removed only in this disposable fixture.
      await client.query(proposed.replaceAll("CONCURRENTLY", ""));
      for (const [i, a] of parityAnchors.entries()) {
        await client.query("INSERT INTO crm.techdesk_case_email_attachments VALUES ($1,$2,$3,$4,$5)",
          [`fixture-${i}`, a.caseId, a.graphMessageId, a.mailboxEmail, JSON.stringify(a.snapshot)]);
      }
      // Null snapshots and old long threads must also survive without a LIMIT.
      await client.query(`INSERT INTO crm.techdesk_case_email_attachments
        SELECT 'long-' || n, 'CASE-10009', 'long-' || n, 'support@example.test',
          jsonb_build_object('conversationId','long-thread','body',repeat('x',2000))
        FROM generate_series(1,1200) n;
        INSERT INTO crm.techdesk_case_email_attachments VALUES
          ('legacy','CASE-10010','legacy','support@example.test',NULL)`);
      const oldSql = `SELECT case_id, mailbox_email, graph_message_id,
        (message_snapshot - 'body' - 'attachments') AS snapshot
        FROM crm.techdesk_case_email_attachments
        WHERE lower(mailbox_email)=lower($1)
          OR message_snapshot->>'smtpMessageId'=ANY($2::text[]) OR case_id=ANY($3::text[])`;
      const toAnchors = (rows: Record<string, unknown>[]) => rows.map(r => ({
        caseId: r.case_id, graphMessageId: r.graph_message_id, mailboxEmail: r.mailbox_email, snapshot: r.snapshot,
      })) as EmailLinkAnchor[];
      const plans: unknown[] = [];
      for (const size of [20000, 200000]) {
        await client.query(`INSERT INTO crm.techdesk_case_email_attachments
          SELECT 'noise-' || n, 'CASE-N' || n, 'noise-' || n,
            CASE WHEN n % 5 = 0 THEN 'other@example.test' ELSE 'support@example.test' END,
            jsonb_build_object('id','snap-' || n,'sourceGraphMessageId','src-' || n,
              'conversationId','conv-' || n,'smtpMessageId','<noise-' || n || '@test>',
              'body',repeat('x',2000),'attachments',jsonb_build_array('ignored'))
          FROM generate_series($1::int,$2::int) n`, [size === 20000 ? 1 : 20001, size]);
        await client.query("ANALYZE crm.techdesk_case_email_attachments");
        for (const messages of [...parityMessages.map(m => [m]), parityMessages,
          [{ id: "legacy" }], [{ conversationId: "long-thread" }]]) {
          const { smtp, cases, identities } = lookupInputs(messages);
          const args = [mailbox, smtp, cases, identities.messageIds, identities.conversationIds];
          const broad = toAnchors((await client.query(oldSql, args.slice(0, 3))).rows);
          const narrow = toAnchors((await client.query(EMAIL_LINK_CANDIDATES_SQL, args)).rows);
          for (const message of messages) expect(matchCaseEmail(message, mailbox, narrow))
            .toBe(matchCaseEmail(message, mailbox, broad));
          if (messages[0]?.conversationId === "long-thread") expect(narrow).toHaveLength(1200);
        }
        // Exercise every index arm at once, using the production query text.
        const args = [mailbox, ["<foreign@test>"], ["CASE-10006"],
          ["direct", "snapshot-direct", "immutable"], ["thread"]];
        const narrowPlan = (await client.query(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${EMAIL_LINK_CANDIDATES_SQL}`, args)).rows[0]["QUERY PLAN"][0];
        const broadPlan = (await client.query(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${oldSql}`, args.slice(0, 3))).rows[0]["QUERY PLAN"][0];
        const planText = JSON.stringify(narrowPlan);
        expect(planText).not.toContain('"Node Type":"Seq Scan"');
        for (const name of ["mailbox_graph", "mailbox_snapshot", "mailbox_source", "mailbox_conversation", "smtp"]) {
          expect(planText).toContain(`email_link_${name}`);
        }
        expect(narrowPlan.Plan["Actual Rows"]).toBe(4);
        plans.push({ size, narrowPlan, broadPlan });
      }
      mkdirSync("../../generated-artifacts/email-link-benchmark", { recursive: true });
      writeFileSync("../../generated-artifacts/email-link-benchmark/plans.json", JSON.stringify(plans, null, 2));
    } finally {
      if (ownsSchema) await client.query("DROP SCHEMA crm CASCADE");
      await client.end();
    }
  }, 120000);
});
export const parityAnchors = [
  anchor("CASE-10001", "direct", { conversationId: "thread", smtpMessageId: "<parent@test>" }),
  anchor("CASE-10002", "conflict", { conversationId: "ambiguous", smtpMessageId: "<conflict@test>" }),
  anchor("CASE-10001", "second", { conversationId: "ambiguous" }),
  anchor("CASE-10003", "source", { sourceGraphMessageId: "immutable", sharedDeliveryState: "pending" }),
  anchor("CASE-10004", "other", { conversationId: "foreign", smtpMessageId: "<foreign@test>" }, "other@example.test"),
  anchor("CASE-10005", "null", undefined),
  anchor("CASE-10006", "cc", { ccRecipients: [{ address: " CC@EXAMPLE.TEST " }] }),
  anchor("CASE-10007", "duplicate"),
  anchor("CASE-10008", "duplicate"),
];
export const parityMessages: Record<string, unknown>[] = [
  { id: "direct", subject: "[CASE-99999]" },
  { id: "snapshot-direct" }, { id: "immutable" }, { id: "duplicate" },
  { id: "reply", conversationId: "thread" },
  { id: "reply", conversationId: "ambiguous" },
  { id: "reply", conversationId: "foreign" },
  { id: "reply", internetMessageId: "<foreign@test>" },
  { id: "reply", internetMessageHeaders: [{ name: "References", value: "<foreign@test> <parent@test>" }] },
  { id: "reply", internetMessageHeaders: [{ name: "In-Reply-To", value: "<parent@test>" }] },
  { id: "reply", conversationId: "thread", subject: "[CASE-10002]" },
  { id: "reply", subject: "[CASE-10001] [CASE-10002]" },
  { id: "direct", isDraft: true },
  { id: "reply", conversationId: "thread", isDraft: true },
  { id: "reply", subject: "[CASE-10001]", from: { emailAddress: { address: "customer@example.test" } } },
  { id: "reply", subject: "[CASE-10001]", from: { emailAddress: { address: "unknown@example.test" } } },
  { id: "reply", subject: "[CASE-10006]", sender: { emailAddress: { address: "cc@example.test" } } },
  { id: "reply", subject: "[CASE-10003]", from: { emailAddress: { address: "customer@example.test" } } },
  {}, { id: "DIRECT" }, { id: "reply", conversationId: "THREAD" },
];
export function lookupInputs(messages: Record<string, unknown>[]) {
  return {
    smtp: messages.flatMap(m => [
      ...(typeof m.internetMessageId === "string" ? [m.internetMessageId] : []),
      ...((m.internetMessageHeaders ?? []) as { value: string }[]).flatMap(h => h.value.match(/<[^<>\s]+>/g) ?? []),
    ]),
    cases: messages.flatMap(m => subjectCaseIds(String(m.subject ?? ""))),
    identities: emailLinkIdentities(messages),
  };
}
beforeEach(__resetStoreForTests);
describe("candidate lookup parity", () => {
  it("preserves the broad lookup's decisions, including ambiguity and pending direct recovery", async () => {
    for (const a of parityAnchors) await upsertAttachment({
      ...a, snapshot: a.snapshot as Parameters<typeof upsertAttachment>[0]["snapshot"],
      attachedBy: "test", attachedAt: "2020-01-01",
    });
    for (const message of parityMessages) {
      const { smtp, cases, identities } = lookupInputs([message]);
      const broad = parityAnchors.filter(a => a.mailboxEmail === mailbox
        || cases.includes(a.caseId) || smtp.includes(a.snapshot?.smtpMessageId ?? ""));
      const candidates = await getEmailLinkAnchors(mailbox.toUpperCase(), smtp, cases, identities);
      expect(matchCaseEmail(message, mailbox, candidates), JSON.stringify(message))
        .toBe(matchCaseEmail(message, mailbox, broad));
    }
    expect(await getEmailLinkAnchors(mailbox, [], [], emailLinkIdentities([{}]))).toEqual([]);
    expect(await getEmailLinkAnchors(mailbox, [], [], emailLinkIdentities([{ id: "direct" }]))).toHaveLength(1);
  });
  it("passes only identity predicates to the database and reuses the caller's client", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] });
    await getEmailLinkAnchors(mailbox, ["<smtp>"], ["CASE-10001"],
      { messageIds: ["opaque"], conversationIds: ["thread"] }, { query } as never);
    expect(query.mock.calls[0]?.[1]).toEqual([mailbox, ["<smtp>"], ["CASE-10001"], ["opaque"], ["thread"]]);
    expect(query.mock.calls[0]?.[0]).not.toMatch(/\bLIMIT\b/);
  });
});
