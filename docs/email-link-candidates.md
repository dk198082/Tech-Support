# Email-to-case candidate lookup

## Contract and rollout

Candidate selection is bounded by the requested immutable IDs, mailbox-bound
conversation IDs, SMTP IDs/references, and subject case IDs—not the mailbox's
total history. It deliberately has **no row limit or age cutoff**. A busy matched
thread or case can still yield many rows: truncating those would hide ambiguity.
The existing matcher remains the authority for direct-match precedence, pending
delivery recovery, draft rejection, participant fallback and conflicting cases.
No Graph access or mailbox authorization rules changed.

All callers supply the identities they actually match, including the strict
Outlook send checker. Hydrating a list message triggers a fresh candidate lookup
before admission, because full metadata may expose conflicting identities.
Queries only return metadata, not archived bodies or attachments.

**Production index changes require separate approval.** No startup migration,
production database, or production schema was changed. The proposed DDL is
`artifacts/api-server/src/scripts/email-link-indexes.proposed.sql`. Before
production rollout, inventory equivalent existing indexes and obtain approval
to build any missing ones concurrently, outside a transaction. Confirm valid
indexes and run ANALYZE and representative EXPLAINs before deploying the query.
Without those indexes the UNION branches can scan repeatedly; the performance
figures below do not apply to an unindexed installation. Do not roll out this
query to production first and add the indexes later.

The existing unique `(case_id, graph_message_id)` index supplies the subject
fallback branch. Five proposed expression/composite indexes cover the other
branches. UNION deduplicates row IDs before retrieving snapshots by primary key.
No historical backfill or message rewrite is necessary.

## Reproducible isolated verification

From the repository root (PostgreSQL binaries are available in this workspace):

```sh
mkdir -p /tmp/techdesk-email-link-bench generated-artifacts/email-link-benchmark
initdb -D generated-artifacts/email-link-benchmark/pgdata -A trust --no-locale
pg_ctl -D generated-artifacts/email-link-benchmark/pgdata \
  -l /tmp/techdesk-email-link-bench/server.log \
  -o "-k /tmp/techdesk-email-link-bench -p 55439 -h ''" start
pnpm --filter @workspace/api-server exec vitest run src/lib/email-link-candidates.test.ts
pg_ctl -D generated-artifacts/email-link-benchmark/pgdata stop
```

The PostgreSQL test only connects to this local Unix socket; it never reads an
application connection string. It creates its own `crm` schema and refuses to
reuse an existing one. The suite drops only the schema it created. Without the
socket, this integration test is explicitly skipped; ordinary unit tests still
run. The disposable cluster and raw EXPLAIN JSON remain under the ignored
`generated-artifacts/email-link-benchmark` directory. Re-running against the
same cluster only needs the start/test/stop commands.

Fixtures include 20,000 then 200,000 unrelated associations (80% in the selected
mailbox), 2KB synthetic bodies, all six lookup branches, null/legacy snapshots,
cross-mailbox copies, pending delivery, conflicting direct/conversation/SMTP
links, participant-only subjects, drafts, and a 1,200-message thread.
Parity compares the actual old SQL and actual new SQL through the unchanged
matcher, both individually and as a mixed mailbox page. Separate unit tests
exercise the in-memory store and caller-owned database client.

## Observed PostgreSQL 16 plans

`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)`, default planner settings, synthetic
data; these are diagnostic observations, not production latency guarantees:

| Unrelated rows | Old rows returned | New rows returned | Old execution | New execution | Old shared blocks | New shared blocks |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 20,000 | 17,210 | 4 | 25.032 ms | 0.097 ms | 766 | 52 |
| 200,000 | 161,210 | 4 | 229.994 ms | 0.113 ms | 7,432 | 58 |

All five proposed indexes appear in the new plan, along with the existing
case-prefix and primary-key indexes. There are no sequential scans in the
selective new plan. Tests assert this structure and complete long-thread
retrieval rather than brittle timing thresholds. Application/network costs
are not included in these server-side timings.
