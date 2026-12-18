import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";

const api = vi.hoisted(() => ({
  createDraft: vi.fn(), saveDraft: vi.fn(), getDraft: vi.fn(), deleteDraft: vi.fn(), fetchWorkspace: vi.fn(),
}));
vi.mock("../lib/email-workspace-api", () => ({
  ...api,
  WorkspaceApiError: class extends Error {
    constructor(m: string, readonly status: number) { super(m); }
    get isConflict() { return this.status === 409; }
  },
}));
import { useComposeDraft } from "./use-compose-draft";
import { WorkspaceApiError } from "../lib/email-workspace-api";

const input = { contextKey: "k", action: "reply" as const, subject: "s", to: ["a@b.c"], cc: [], bcc: [], html: "<p>x</p>", text: "x", signatureId: null, attachmentRefs: [] };
const setup = () => renderHook(() => useComposeDraft({
  mode: "personal", contextKey: "k", enabled: true, autosave: false, drafts: [], workspaceSettled: true, getInput: () => input,
}));

beforeEach(() => {
  vi.clearAllMocks();
  api.fetchWorkspace.mockResolvedValue({ drafts: [] });
});

describe("useComposeDraft", () => {
  it("creates then saves with the returned revision", async () => {
    api.createDraft.mockResolvedValue({ id: "d1", revision: 1 });
    api.saveDraft.mockResolvedValue({ id: "d1", revision: 2 });
    const { result } = setup();
    await waitFor(() => expect(result.current.resuming).toBe(false));
    act(() => result.current.markDirty());
    await act(async () => { await result.current.saveNow(); });
    act(() => result.current.markDirty());
    let saved: { revision: number } | null = null;
    await act(async () => { saved = await result.current.saveNow(); });
    expect(api.saveDraft).toHaveBeenCalledWith("personal", "d1", expect.objectContaining({ revision: 1 }));
    expect(saved).toEqual({ id: "d1", revision: 2 });
  });
  it("reports a conflict and keeps the editor content dirty", async () => {
    api.createDraft.mockRejectedValue(new WorkspaceApiError("changed", 409));
    const { result } = setup();
    await waitFor(() => expect(result.current.resuming).toBe(false));
    act(() => result.current.markDirty());
    let saved: unknown = "x";
    await act(async () => { saved = await result.current.saveNow(); });
    expect(saved).toBeNull();
    expect(result.current.status).toBe("conflict");
    expect(result.current.isDirty()).toBe(true);
  });
  it("reports other save errors", async () => {
    api.createDraft.mockRejectedValue(new Error("offline"));
    const { result } = setup();
    await waitFor(() => expect(result.current.resuming).toBe(false));
    act(() => result.current.markDirty());
    await act(async () => { await result.current.saveNow(); });
    expect(result.current.status).toBe("error");
  });
  it("resumes the exact-context saved draft from the server", async () => {
    api.fetchWorkspace.mockResolvedValue({ drafts: [{ id: "d9", contextKey: "k", revision: 3 }] });
    api.getDraft.mockResolvedValue({ ...input, id: "d9", revision: 3, updatedAt: new Date().toISOString() });
    const { result } = setup();
    await waitFor(() => expect(result.current.resumed?.id).toBe("d9"));
    expect(result.current.status).toBe("saved");
  });
  it("surfaces a resume failure without crashing", async () => {
    api.fetchWorkspace.mockResolvedValue({ drafts: [{ id: "d9", contextKey: "k", revision: 3 }] });
    api.getDraft.mockRejectedValue(new WorkspaceApiError("busy", 409));
    const { result } = setup();
    await waitFor(() => expect(result.current.status).toBe("error"));
    expect(result.current.error).toMatch(/could not be loaded/);
  });
  it("keeps the editor in its loading state until initial draft discovery completes", async () => {
    let finish!: (value: { drafts: [] }) => void;
    api.fetchWorkspace.mockReturnValue(new Promise(resolve => { finish = resolve; }));
    const { result } = setup();
    expect(result.current.resuming).toBe(true);
    await act(async () => { finish({ drafts: [] }); });
    expect(result.current.resuming).toBe(false);
  });
  it("discovers the latest saved version when the same composer is reopened", async () => {
    const { result, rerender } = renderHook(({ enabled }) => useComposeDraft({
      mode: "personal", contextKey: "k", enabled, autosave: false, drafts: [], workspaceSettled: true, getInput: () => input,
    }), { initialProps: { enabled: true } });
    await waitFor(() => expect(result.current.resuming).toBe(false));
    rerender({ enabled: false });
    api.fetchWorkspace.mockResolvedValue({ drafts: [{ id: "d9", contextKey: "k", revision: 4 }] });
    api.getDraft.mockResolvedValue({ ...input, html: "<p>Latest saved text</p>", id: "d9", revision: 4, updatedAt: new Date().toISOString() });
    rerender({ enabled: true });
    await waitFor(() => expect(result.current.resumed?.html).toBe("<p>Latest saved text</p>"));
  });
});
