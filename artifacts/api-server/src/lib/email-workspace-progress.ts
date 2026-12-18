import { pool } from "@workspace/db";
import { EmailWorkspaceError } from "./email-workspace-model.js";
import { ensureEmailWorkspaceSchema, type WorkspaceScope } from "./email-workspace-store.js";

export interface PreparationProgress {
  revision: number;
  phase: "preparing" | "transferring" | "dispatching" | "accepted" | "cancelled" | "failed" | "unknown";
  fileIndex: number;
  fileCount: number;
  fileName: string;
  fileBytes: number;
  fileSize: number;
  transferredBytes: number;
  totalBytes: number;
  cancelRequested: boolean;
  updatedAt: string;
}
export type FileProgress = Pick<PreparationProgress, "fileIndex" | "fileCount" | "fileName" | "fileBytes" | "fileSize" | "transferredBytes" | "totalBytes">;
const args = (s: WorkspaceScope, id: string, revision: number) => [s.userId, s.mode, s.mailboxEmail.toLowerCase(), id, revision];
const cancelled = () => Object.assign(new EmailWorkspaceError(409, "Preparation cancelled. Email was not sent; your original working draft is unchanged."), { emailNotSent: true });

/** Progress is advisory; the existing durable draft claim remains the send lock.
 * Updates and cancellation compete on the same row, including the final dispatch
 * boundary, so another instance can cancel without a process-local token. */
export async function readPreparation(s: WorkspaceScope, id: string, revision: number): Promise<PreparationProgress | null> {
  await ensureEmailWorkspaceSchema();
  const result = await pool.query(`SELECT preparation FROM email_workspace_drafts
    WHERE user_id=$1 AND mode=$2 AND mailbox_email=$3 AND id=$4 AND revision=$5`, args(s, id, revision));
  if (!result.rowCount) throw new EmailWorkspaceError(404, "Saved draft is unavailable or has changed.");
  const progress = result.rows[0].preparation as PreparationProgress | null;
  return progress?.revision === revision ? progress : null;
}
export async function cancelPreparation(s: WorkspaceScope, id: string, revision: number): Promise<PreparationProgress> {
  await ensureEmailWorkspaceSchema();
  const result = await pool.query(`UPDATE email_workspace_drafts SET preparation=preparation ||
    jsonb_build_object('cancelRequested',true,'updatedAt',now())
    WHERE user_id=$1 AND mode=$2 AND mailbox_email=$3 AND id=$4 AND revision=$5 AND status='sending'
    AND preparation->>'revision'=$5::text
    AND preparation->>'phase' IN ('preparing','transferring') RETURNING preparation`, args(s, id, revision));
  if (!result.rowCount) throw new EmailWorkspaceError(409, "Cancellation is unavailable. Dispatch may have started; do not retry. Wait for the send result or check Sent Items.");
  return result.rows[0].preparation;
}
export async function beginPreparation(s: WorkspaceScope, id: string, revision: number) {
  const progress: PreparationProgress = {
    revision, phase: "preparing", fileIndex: 0, fileCount: 0, fileName: "", fileBytes: 0, fileSize: 0,
    transferredBytes: 0, totalBytes: 0, cancelRequested: false, updatedAt: new Date().toISOString(),
  };
  const result = await pool.query(`UPDATE email_workspace_drafts SET preparation=$6::jsonb
    WHERE user_id=$1 AND mode=$2 AND mailbox_email=$3 AND id=$4 AND revision=$5 AND status='sending'`,
  [...args(s, id, revision), JSON.stringify(progress)]);
  if (!result.rowCount) throw new EmailWorkspaceError(409, "Draft preparation is unavailable.");
  const update = async (patch: Partial<PreparationProgress>, checkCancellation = true) => {
    const result = await pool.query(`UPDATE email_workspace_drafts SET preparation=preparation || $6::jsonb
      WHERE user_id=$1 AND mode=$2 AND mailbox_email=$3 AND id=$4 AND revision=$5 AND status='sending'
      ${checkCancellation ? "AND preparation->>'cancelRequested'='false'" : ""}
      RETURNING preparation`, [...args(s, id, revision), JSON.stringify({ ...patch, updatedAt: new Date().toISOString() })]);
    if (!result.rowCount) throw cancelled();
  };
  return {
    check: () => update({}),
    report: (p: FileProgress) => update({ ...p, phase: "transferring" }),
    dispatch: () => update({ phase: "dispatching" }),
    finish: (phase: PreparationProgress["phase"]) => update({ phase }, false),
  };
}
