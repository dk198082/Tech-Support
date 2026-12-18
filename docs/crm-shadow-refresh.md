# Shadow CRM refresh safety and cost

## Source investigation

The development shadow database exposes `modifiedon` and `is_deleted` on
accounts, contacts, assets and service locations. It does not expose
`versionnumber` on those four tables. TechDesk contacts/assets expose
`created_at`, not a general update version; assignment overrides expose
`updated_at`. Neither the schema nor the application establishes a transactional
change feed with deletion tombstones for every entity.

Consequently, `MAX(modifiedon)`, maximum versions, counts, `xmin`, PostgreSQL
statistics and app-local invalidation are **not** authoritative change markers.
They can miss corrections, unchanged timestamps, physical removals, same-count
replacements, imports and writes made by another API instance. No upstream
replicator behavior is assumed from the mere presence of these columns.

## Implemented reconciliation

The provider maintains process-local raw table baselines, complete ID/SHA-256
content manifests, and a separately normalized serving snapshot. Every stale
check:

1. Uses at most two bulk connections from the five-connection pool.
2. Reads each table's complete ID/content manifest and verifies source row count,
   source distinct IDs, loaded distinct IDs and nonempty IDs in a repeatable-read,
   read-only transaction.
3. Reuses unchanged raw rows; reads only new/changed IDs in bounded batches from
   the same transaction. Every requested changed ID must occur exactly once.
   Large change sets switch back to complete, ordered, integrity-checked pages.
4. Reconciles physical removals **only in memory**. No source tables, retained
   records, cases, histories, or assignment rows are deleted.
5. Reads TechDesk assignment overrides independently, after native hydration.
   Changed overrides re-normalize from raw source rows, not from previously moved
   records. Removing an override restores native account/location values.
6. Reuses normalized collections when both table content and overrides are
   unchanged. Otherwise it remaps with current account dependencies and reapplies
   the existing cross-source unique-ID checks.
7. Publishes the candidate snapshot and all baselines together only on success.
   An in-process creation/reassignment racing the read rejects the candidate
   rather than overwriting the mutation or advancing freshness.

The SHA-256 function is built into the deployed PostgreSQL version; no extension,
DDL, trigger, integration or native Dynamics write is introduced. Hashes cover
the entire source row so new mapped columns cannot silently escape invalidation.
As with any content digest, this relies on SHA-256 collision resistance, not
mathematical identity of the underlying bytes.

## Retention and module semantics

Native account/contact/asset `is_deleted` flags do **not** introduce new filtering:
those records keep the existing retention behavior. Service locations retain the
existing `is_deleted IS NOT TRUE` visibility rule. TechDesk contacts/assets remain
separate, app-owned records; reassignment never updates Dynamics relationships or
historical case accounts. Moved assets lose incompatible service-location links.

An optional table absent at cold start is supported and rechecked later. Once
observed, a disappearing table is an error, including when it was empty. It must
not silently replace retained cache contents with an empty collection.

## Freshness, errors and recovery

The five-minute stale-access policy remains. `liveFetchedAt` advances only after
a complete successful check, even if no data changed; it is bounded by the start
of the check, not the end of a slow load. Failures retain the last successful
snapshot and timestamp, expose the actual error, and back off automatic retries
for 30 seconds. Reads still hard-fail after 15 minutes of stale data with an error.

The existing authenticated CRM refresh action calls `forceRefresh()`. This waits
for any current check, then performs a complete source reload, ignoring cached
fingerprint comparisons. Failures propagate to every caller. It bypasses automatic
retry backoff and rebuilds baselines only after successful publication. No
persistent cache is trusted across restarts: cold startup still fully hydrates
from the authoritative shadow database.

## Cost limits and verification

This is not upstream CDC. Every check still scans and hashes source rows and
counts IDs; raw baselines and fingerprints also consume extra process memory.
The reduction is full-row transfer, repeated normalization and unnecessary
hydration. The compact manifest is read in one query: paginating computed hashes
with OFFSET repeatedly hashes skipped rows and was substantially slower on the
real contact table. Full-row recovery keeps the established stable pagination.

A bounded, read-only smoke check against 5,000 real contacts observed 1,480 ms
initial hydration and 428 ms for an unchanged manifest check. This is evidence
that the SQL and unchanged path work, not a production-wide throughput guarantee.
Unit regressions cover unchanged reads, same-count replacements, backward
timestamps, physical removal, soft deletion retention, incomplete/duplicate IDs,
snapshot consistency, optional modules, TechDesk creation, override changes,
concurrent mutations, failed refresh backoff, hard staleness and full recovery.
