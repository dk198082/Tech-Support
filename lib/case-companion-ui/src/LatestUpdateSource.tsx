export interface LatestUpdateSourceDetails {
  status: "verified" | "stale" | "missing" | "unavailable";
  latestUpdate: string;
  subject?: string;
  timestamp?: string;
}

/** Never attach source details to optimistic or locally inferred summary text. */
export function LatestUpdateSource({ text, source, loading, error }: {
  text: string;
  source?: LatestUpdateSourceDetails;
  loading?: boolean;
  error?: boolean;
}) {
  if (!text.trim()) return null;
  const matches = source?.latestUpdate === text;
  const date = source?.timestamp ? new Date(source.timestamp) : null;
  const verified = !error && !loading && matches
    && (source?.status === "verified" || source?.status === "stale")
    && date && Number.isFinite(date.getTime());
  return (
    <div className="mt-2 break-words text-xs text-muted-foreground" data-testid="latest-update-source" aria-live="polite">
      {verified ? <>
        <p>Source email: {source.subject?.trim() || "(No subject)"}</p>
        <p><time dateTime={source.timestamp}>{date.toLocaleString(undefined, {
          year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short",
        })}</time></p>
        {source.status === "stale" && <p>Newer case email exists. This update may be out of date.</p>}
      </> : <p>{loading ? "Checking source email…"
        : !error && matches && source?.status === "missing"
          ? "No verified source email recorded. This update may be out of date."
          : "Source email details unavailable. This update may be out of date."}</p>}
    </div>
  );
}
