import { useState } from "react";
import { PhoneCall, Mail, MessageSquare, AlertCircle, CheckCircle2, FileText, Plus, Save, X, ExternalLink } from "lucide-react";
import { LogEntry } from "../lib/types";

interface Props {
  entries: LogEntry[];
  onAddEntry: (entry: LogEntry) => void;
  /** Called when the agent clicks "View email" on a log entry that has an emailId. */
  onEmailLinkClick?: (emailId: string) => void;
}

const entryConfig: Record<LogEntry["type"], { icon: typeof PhoneCall; color: string; label: string }> = {
  call:          { icon: PhoneCall,     color: "bg-[#007AFF]",  label: "Call" },
  email:         { icon: Mail,          color: "bg-[#5856D6]",  label: "Email" },
  note:          { icon: FileText,      color: "bg-[#AF52DE]",  label: "Note" },
  system:        { icon: AlertCircle,   color: "bg-[#8E8E93]",  label: "System" },
  status_change: { icon: MessageSquare, color: "bg-[#FF9500]",  label: "Status Change" },
  created:       { icon: CheckCircle2,  color: "bg-[#34C759]",  label: "Created" },
};

function timestampFromLogId(id?: string): Date | null {
  const match = id?.match(/(?:^|-)(\d{13})(?:-|$)/);
  if (!match) return null;
  const date = new Date(Number(match[1]));
  return Number.isFinite(date.getTime()) ? date : null;
}

function timestampDate(timestamp: string, id?: string): Date | null {
  const value = timestamp.trim();
  const relative = value.match(/^(Today|Yesterday)\s+(.+)$/i);
  if (relative) {
    const idDate = timestampFromLogId(id);
    if (idDate) return idDate;
    const clock = new Date(`Jan 1, 2000 ${relative[2]}`);
    if (Number.isFinite(clock.getTime())) {
      const date = new Date();
      if (relative[1].toLowerCase() === "yesterday") date.setDate(date.getDate() - 1);
      date.setHours(clock.getHours(), clock.getMinutes(), 0, 0);
      return date;
    }
  }

  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) ? parsed : null;
}

export function formatLogTimestamp(timestamp: string, id?: string): string {
  const date = timestampDate(timestamp, id);
  if (!date) return timestamp;
  const day = date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
  const time = date.toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
  return `${day} ${time}`;
}

export function LogTab({ entries, onAddEntry, onEmailLinkClick }: Props) {
  const [addingNote, setAddingNote] = useState(false);
  const [noteText, setNoteText] = useState("");
  const sortedEntries = [...entries].sort((a, b) => {
    const aTime = timestampDate(a.timestamp, a.id)?.getTime() ?? Number.NEGATIVE_INFINITY;
    const bTime = timestampDate(b.timestamp, b.id)?.getTime() ?? Number.NEGATIVE_INFINITY;
    return bTime - aTime;
  });

  function saveNote() {
    if (!noteText.trim()) return;
    const now = new Date();
    const timeStr = now.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", hour12: true });
    onAddEntry({
      id: `note-${Date.now()}`,
      type: "note",
      actor: "J. Martinez",
      timestamp: `Today ${timeStr}`,
      description: noteText.trim(),
    });
    setNoteText("");
    setAddingNote(false);
  }

  return (
    <div className="td-case-log p-6 space-y-4">
      {/* Add Note toggle */}
      {!addingNote ? (
        <button
          onClick={() => setAddingNote(true)}
          data-testid="btn-add-note"
          className="flex items-center gap-2 text-sm font-semibold text-primary border border-primary rounded-full px-4 py-1.5 hover:bg-primary hover:text-white transition-colors"
        >
          <Plus className="w-3.5 h-3.5" />
          Add Note
        </button>
      ) : (
        <div
          className="border border-primary/40 rounded-lg p-4 bg-[#F8F9FF] space-y-3"
          data-testid="panel-add-note"
        >
          <div className="text-xs font-semibold text-primary uppercase tracking-wider">New Note</div>
          <textarea
            autoFocus
            value={noteText}
            onChange={e => setNoteText(e.target.value)}
            data-testid="input-note-text"
            rows={3}
            placeholder="Add a note to the case log…"
            className="w-full text-sm border border-[#E5E5EA] rounded-md px-3 py-2 focus:outline-none focus:ring-2 focus:ring-primary/30 resize-none bg-white"
          />
          <div className="flex items-center gap-2">
            <button
              onClick={saveNote}
              disabled={!noteText.trim()}
              data-testid="btn-save-note"
              className="flex items-center gap-1.5 text-sm font-semibold bg-primary text-white rounded-full px-4 py-1.5 hover:bg-primary/90 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            >
              <Save className="w-3.5 h-3.5" />
              Save Note
            </button>
            <button
              onClick={() => { setAddingNote(false); setNoteText(""); }}
              data-testid="btn-cancel-note"
              className="flex items-center gap-1.5 text-sm font-medium text-muted-foreground border border-[#E5E5EA] rounded-full px-4 py-1.5 hover:bg-[#F0F2F5] transition-colors"
            >
              <X className="w-3.5 h-3.5" />
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Timeline */}
      <div className="relative">
        <div className="absolute left-[15px] top-0 bottom-0 w-0.5 bg-gradient-to-b from-transparent via-[#E5E5EA] to-transparent" />
        <div className="space-y-5">
          {sortedEntries.map(entry => {
            const cfg = entryConfig[entry.type];
            const Icon = cfg.icon;
            return (
              <div key={entry.id} className="relative flex items-start gap-4 pl-1" data-testid={`log-entry-${entry.id}`}>
                <div className={`relative z-10 flex items-center justify-center w-8 h-8 rounded-full ${cfg.color} text-white shadow-sm shrink-0`}>
                  <Icon className="w-3.5 h-3.5" />
                </div>
                <div className="flex-1 bg-white border border-[#E5E5EA] rounded-lg p-3.5 shadow-sm min-w-0">
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-xs font-bold text-foreground">{cfg.label}</span>
                      <span className="text-xs text-muted-foreground truncate">by {entry.actor}</span>
                    </div>
                    <span className="text-xs text-muted-foreground whitespace-nowrap shrink-0">{formatLogTimestamp(entry.timestamp, entry.id)}</span>
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-sm text-foreground/80 leading-relaxed whitespace-pre-line">
                      {/* Strip the internal "Auto-intake source email ID: <id>" line that
                          exists only for server-side dedup — agents don't need to see it. */}
                      {entry.description.startsWith("Auto-intake source email ID:")
                        ? entry.description.split("\n").slice(1).join("\n").trim()
                        : entry.description}
                    </p>
                    {entry.emailId && onEmailLinkClick && (
                      <button
                        onClick={() => onEmailLinkClick(entry.emailId!)}
                        className="flex items-center gap-1 text-xs font-medium text-primary hover:underline whitespace-nowrap shrink-0"
                        data-testid={`log-email-link-${entry.id}`}
                      >
                        <ExternalLink className="w-3 h-3" />
                        View email
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
