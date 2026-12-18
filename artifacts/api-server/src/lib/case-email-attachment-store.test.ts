import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getPool: vi.fn(),
  query: vi.fn(),
  storeCaseFile: vi.fn(),
  fetchCaseFile: vi.fn(),
}));

vi.mock("./d365crm-db.js", () => ({ getD365CrmPool: mocks.getPool }));
vi.mock("./case-file-storage.js", () => ({
  createCaseEmailAttachmentObjectPath: () => "/private/archived-file",
  storeCaseFile: mocks.storeCaseFile,
  fetchCaseFile: mocks.fetchCaseFile,
}));
vi.mock("./logger.js", () => ({ logger: { warn: vi.fn() } }));
vi.mock("./graph-client.js", () => ({ getGraphToken: vi.fn() }));
vi.mock("./support-mailbox.js", () => ({
  getSupportMailboxEmail: () => "support@example.com",
  LEGACY_SUPPORT_MAILBOX: "legacy@example.com",
}));

type Store = typeof import("./case-email-attachment-store.js");
type Row = Record<string, unknown>;

let store: Store;
let rows: Map<string, Row>;
const metadata = {
  caseId: "case-1",
  graphMessageId: "message-1",
  attachmentId: "attachment-1",
  name: "report.pdf",
  sizeBytes: 123,
  contentType: "application/pdf",
};
const missing = new Error("Microsoft attachment fetch failed (404)");
const rowKey = (values: unknown[]) => values.slice(0, 3).join("\0");

// Model only the store's SQL operations. Assert their critical expressions
// separately below: this mock does not replace executing SQL against Postgres.
async function query(sql: string, values: unknown[]) {
  if (sql.startsWith("INSERT")) {
    const key = rowKey(values);
    const existing = rows.get(key);
    const row = {
      ...existing,
      case_id: values[0],
      graph_message_id: values[1],
      attachment_id: values[2],
      name: values[3],
      size_bytes: values[4] ?? existing?.["size_bytes"],
      content_type: values[5],
      status: existing?.["status"] ?? "recoverable",
      recovery_attempts: existing?.["recovery_attempts"] ?? 0,
    };
    rows.set(key, row);
    return { rows: [{ ...row }] };
  }
  if (sql.startsWith("UPDATE")) {
    const row = rows.get(rowKey(values))!;
    if (sql.includes("SET object_path")) {
      Object.assign(row, {
        object_path: values[3], status: "available", size_bytes: values[4],
        last_recovery_error: null, recovery_attempts: 0,
      });
    } else if (row["status"] !== "available") {
      const attempts = values[3] ? Number(row["recovery_attempts"]) + 1 : 0;
      Object.assign(row, {
        status: values[3] && attempts >= 3 ? "unavailable" : "recoverable",
        recovery_attempts: attempts,
        last_recovery_error: values[4],
      });
    }
    return { rows: [{ ...row }] };
  }
  if (sql.startsWith("SELECT")) {
    const found = [...rows.values()].filter(row =>
      row["case_id"] === values[0]
      && (values.length === 1 || (
        (values[1] as string[]).includes(String(row["graph_message_id"]))
        && row["attachment_id"] === values[2]
      )),
    );
    return { rows: found.map(row => ({ ...row })) };
  }
  throw new Error(`Unexpected store query: ${sql}`);
}

beforeEach(async () => {
  vi.resetModules();
  vi.resetAllMocks();
  rows = new Map();
  mocks.query.mockImplementation(query);
  mocks.storeCaseFile.mockResolvedValue(undefined);
  mocks.fetchCaseFile.mockResolvedValue(new Response("archived content"));
  store = await import("./case-email-attachment-store.js");
});

afterEach(() => vi.unstubAllGlobals());

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

describe.each(["memory", "PostgreSQL"] as const)("%s attachment recovery races", backend => {
  const bytes = Buffer.alloc(metadata.sizeBytes, "x");
  beforeEach(() => {
    mocks.getPool.mockReturnValue(backend === "PostgreSQL" ? { query: mocks.query } : null);
    mocks.fetchCaseFile.mockImplementation(async () => new Response(bytes));
  });

  async function expectArchiveReadable() {
    const record = await store.getEmailAttachmentRecord(
      metadata.caseId, [metadata.graphMessageId], metadata.attachmentId,
    );
    expect(record).toMatchObject({
      availability: "available", objectPath: "/private/archived-file", sizeBytes: bytes.length,
    });
    expect(record?.lastRecoveryError).toBeUndefined();
    const response = await store.fetchArchivedEmailAttachment(record!);
    expect(Buffer.from(await response!.arrayBuffer())).toEqual(bytes);
    expect(mocks.fetchCaseFile).toHaveBeenLastCalledWith("/private/archived-file");
    expect(mocks.storeCaseFile).toHaveBeenCalledTimes(1);
  }

  it.each([false, true])("keeps an archive after late failure (permanent=%s)", async permanent => {
    await store.persistEmailAttachmentBytes(metadata, bytes);
    for (let attempt = 0; attempt < 3; attempt++) {
      await store.recordEmailAttachmentFailure(metadata, new Error("late failure"), permanent);
    }
    await expectArchiveReadable();
    if (backend === "PostgreSQL") {
      expect(rows.get(rowKey([metadata.caseId, metadata.graphMessageId, metadata.attachmentId]))?.recovery_attempts)
        .toBe(0);
    }
  });

  it.each([404, 503])("keeps the winning archive when concurrent recovery later fails with %s", async status => {
    const started = deferred<void>();
    const lateResponse = deferred<Response>();
    const fetchMock = vi.fn()
      .mockImplementationOnce(() => {
        started.resolve();
        return lateResponse.promise;
      })
      .mockResolvedValueOnce(new Response(JSON.stringify({
        name: metadata.name, contentType: metadata.contentType, contentBytes: bytes.toString("base64"),
      })));
    vi.stubGlobal("fetch", fetchMock);
    const input = {
      caseId: metadata.caseId, graphMessageId: metadata.graphMessageId,
      graphOwner: "me", token: "fixture-token",
      attachments: [{ id: metadata.attachmentId, name: metadata.name, contentType: metadata.contentType }],
    };
    const failingRecovery = store.archiveGraphEmailAttachments(input);
    await started.promise;
    await store.archiveGraphEmailAttachments(input);
    lateResponse.resolve(new Response(null, { status }));
    await failingRecovery;
    await expectArchiveReadable();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    for (const [url] of fetchMock.mock.calls) {
      expect(url).toContain("/me/messages/");
      expect(url).not.toContain("/users/");
    }
  });

  if (backend === "PostgreSQL") {
    it("guards the failure UPDATE even when success happens after ensure returns", async () => {
      const updating = deferred<void>();
      const release = deferred<void>();
      mocks.query.mockImplementation(async (sql: string, values: unknown[]) => {
        if (sql.includes("SET status")) {
          updating.resolve();
          await release.promise;
          expect(sql).toContain("AND status <> 'available'");
        }
        return query(sql, values);
      });
      const failure = store.recordEmailAttachmentFailure(metadata, missing, true);
      await updating.promise;
      await store.persistEmailAttachmentBytes(metadata, bytes);
      release.resolve();
      await failure;
      await expectArchiveReadable();
      expect(rows.get(rowKey([metadata.caseId, metadata.graphMessageId, metadata.attachmentId]))?.recovery_attempts)
        .toBe(0);
    });
  } else {
    it("preserves an existing object path on a non-available record", async () => {
      await store.ensureEmailAttachmentRecord({ ...metadata, objectPath: "/private/archived-file" });
      await store.recordEmailAttachmentFailure(metadata, new Error("temporary outage"));
      expect(await store.getEmailAttachmentRecord(
        metadata.caseId, [metadata.graphMessageId], metadata.attachmentId,
      )).toMatchObject({ objectPath: "/private/archived-file", availability: "recoverable" });
    });

    it("does not use a stale memory record when success occurs during ensure", async () => {
      const storing = deferred<void>();
      const release = deferred<void>();
      mocks.storeCaseFile.mockImplementationOnce(() => {
        storing.resolve();
        return release.promise;
      });
      const success = store.persistEmailAttachmentBytes(metadata, bytes);
      await storing.promise;
      release.resolve();
      // Ensure sees a recoverable record, then yields while success commits.
      const failure = store.recordEmailAttachmentFailure(metadata, missing, true);
      await Promise.all([success, failure]);
      await expectArchiveReadable();
    });
  }
});

describe.each(["memory", "PostgreSQL"] as const)("%s recovery accounting", backend => {
  beforeEach(() => {
    mocks.getPool.mockReturnValue(backend === "PostgreSQL" ? { query: mocks.query } : null);
  });

  const getRecord = () => store.getEmailAttachmentRecord(
    metadata.caseId, [metadata.graphMessageId], metadata.attachmentId,
  );

  it("requires three consecutive confirmed 404s and preserves retries when ensuring metadata", async () => {
    for (let attempt = 1; attempt <= 4; attempt++) {
      await store.recordEmailAttachmentFailure(metadata, missing, true);
      const expected = attempt >= 3 ? "unavailable" : "recoverable";
      expect(await getRecord()).toMatchObject({
        availability: expected, lastRecoveryError: missing.message,
      });
      await store.ensureEmailAttachmentRecord({ ...metadata, name: "renamed.pdf" });
      expect(await getRecord()).toMatchObject({ availability: expected, name: "renamed.pdf" });
    }
  });

  it.each([
    new Error("Microsoft attachment fetch failed (429)"),
    new Error("Microsoft attachment fetch failed (503)"),
    new Error("network timeout"),
  ])("resets confirmed misses after a transient failure: %s", async error => {
    await store.recordEmailAttachmentFailure(metadata, missing, true);
    await store.recordEmailAttachmentFailure(metadata, missing, true);
    await store.recordEmailAttachmentFailure(metadata, error);
    expect(await getRecord()).toMatchObject({
      availability: "recoverable", lastRecoveryError: error.message,
    });
    for (let attempt = 1; attempt <= 3; attempt++) {
      await store.recordEmailAttachmentFailure(metadata, missing, true);
      expect((await getRecord())?.availability).toBe(attempt === 3 ? "unavailable" : "recoverable");
    }
  });

  it("reopens an unavailable record after a transient failure and restarts retries", async () => {
    for (let i = 0; i < 3; i++) await store.recordEmailAttachmentFailure(metadata, missing, true);
    await store.recordEmailAttachmentFailure(metadata, "temporary error");
    await store.recordEmailAttachmentFailure(metadata, missing, true);
    expect((await getRecord())?.availability).toBe("recoverable");
  });

  it("keeps retry counters isolated between attachments", async () => {
    await store.recordEmailAttachmentFailure(metadata, missing, true);
    await store.recordEmailAttachmentFailure(metadata, missing, true);
    const other = { ...metadata, attachmentId: "attachment-2" };
    await store.recordEmailAttachmentFailure(other, missing, true);
    expect((await store.getEmailAttachmentRecord(
      other.caseId, [other.graphMessageId], other.attachmentId,
    ))?.availability).toBe("recoverable");
    await store.recordEmailAttachmentFailure(metadata, missing, true);
    expect((await getRecord())?.availability).toBe("unavailable");
  });

  it("clears recovery state on successful archive and never downgrades available bytes", async () => {
    for (let i = 0; i < 3; i++) await store.recordEmailAttachmentFailure(metadata, missing, true);
    const archived = await store.persistEmailAttachmentBytes(metadata, Buffer.from("archive"));
    expect(archived).toMatchObject({
      availability: "available", objectPath: "/private/archived-file", sizeBytes: 7,
    });
    expect(archived.lastRecoveryError).toBeUndefined();
    const archivedMetadata = { ...metadata, sizeBytes: 7 };
    for (let i = 0; i < 3; i++) await store.recordEmailAttachmentFailure(archivedMetadata, missing, true);
    await store.recordEmailAttachmentFailure(archivedMetadata, new Error("temporary failure"));
    const record = (await getRecord())!;
    expect(record).toEqual(archived);
    expect((await store.fetchArchivedEmailAttachment(record))?.ok).toBe(true);
    expect(mocks.fetchCaseFile).toHaveBeenCalledWith("/private/archived-file");
  });
});

describe("PostgreSQL update safeguards", () => {
  beforeEach(() => mocks.getPool.mockReturnValue({ query: mocks.query }));

  it("atomically counts consecutive misses, resets transient failures, and excludes archives", async () => {
    await store.recordEmailAttachmentFailure(metadata, missing, true);
    const [sql, values] = mocks.query.mock.calls.find(([sql]) => sql.startsWith("UPDATE"))!;
    expect(sql).toContain("WHEN $4::boolean = TRUE AND recovery_attempts + 1 >= 3 THEN 'unavailable'");
    expect(sql).toMatch(/recovery_attempts = CASE\s+WHEN \$4::boolean = TRUE THEN recovery_attempts \+ 1\s+ELSE 0/);
    expect(sql).toContain("AND status <> 'available'");
    expect(values).toEqual([
      metadata.caseId, metadata.graphMessageId, metadata.attachmentId, true, missing.message,
    ]);
    await store.recordEmailAttachmentFailure(metadata, new Error("transient"));
    expect(mocks.query.mock.lastCall?.[1].slice(3)).toEqual([false, "transient"]);
  });

  it("resets counters and errors when bytes are archived", async () => {
    await store.persistEmailAttachmentBytes(metadata, Buffer.from("archive"));
    const [sql] = mocks.query.mock.calls.find(([sql]) => sql.startsWith("UPDATE"))!;
    expect(sql).toContain("last_recovery_error = NULL, recovery_attempts = 0");
  });
});

it("retains the three-miss threshold in memory when database writes fail", async () => {
  mocks.getPool.mockReturnValue({ query: mocks.query });
  mocks.query.mockRejectedValue(new Error("database temporarily unavailable"));
  for (let attempt = 1; attempt <= 3; attempt++) {
    await store.recordEmailAttachmentFailure(metadata, missing, true);
    mocks.getPool.mockReturnValue(null);
    const record = await store.getEmailAttachmentRecord(
      metadata.caseId, [metadata.graphMessageId], metadata.attachmentId,
    );
    expect(record?.availability).toBe(attempt === 3 ? "unavailable" : "recoverable");
    mocks.getPool.mockReturnValue({ query: mocks.query });
  }
});
