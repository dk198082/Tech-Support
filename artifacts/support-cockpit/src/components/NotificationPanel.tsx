import { useRef, useEffect } from "react";
import { Bell, X, CheckCheck, AlertTriangle, AlertOctagon } from "lucide-react";
import type { SlaNotification } from "../lib/notifications";
import { formatNotificationTime } from "../lib/notifications";

interface Props {
  notifications: SlaNotification[];
  open: boolean;
  onToggle: () => void;
  onClose: () => void;
  onDismiss: (id: string) => void;
  onMarkAllRead: () => void;
  onSelectCase: (caseId: string) => void;
}

export function NotificationPanel({
  notifications,
  open,
  onToggle,
  onClose,
  onDismiss,
  onMarkAllRead,
  onSelectCase,
}: Props) {
  const panelRef = useRef<HTMLDivElement>(null);
  const unreadCount = notifications.filter(n => !n.isRead).length;

  /* ── click outside to close ──────────────────────────────── */
  useEffect(() => {
    if (!open) return;
    function handleClick(e: MouseEvent) {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) {
        onClose();
      }
    }
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, [open, onClose]);

  return (
    <div className="relative" ref={panelRef}>
      {/* Bell button */}
      <button
        onClick={onToggle}
        className="relative cursor-pointer hover:bg-white/10 p-2 rounded-full transition-colors"
        data-testid="button-notifications"
        aria-label={`Notifications${unreadCount > 0 ? `, ${unreadCount} unread` : ""}`}
      >
        <Bell className="w-5 h-5" />
        {unreadCount > 0 && (
          <span
            className="absolute top-1 right-1.5 min-w-[16px] h-4 bg-destructive text-[10px] font-bold flex items-center justify-center rounded-full leading-none px-0.5"
            data-testid="badge-notification-count"
          >
            {unreadCount > 99 ? "99+" : unreadCount}
          </span>
        )}
      </button>

      {/* Dropdown panel */}
      {open && (
        <div
          className="absolute right-0 top-[calc(100%+8px)] w-[360px] bg-white rounded-lg shadow-xl border border-[#E5E5EA] z-[200] overflow-hidden"
          data-testid="notification-panel"
        >
          {/* Header */}
          <div className="flex items-center justify-between px-4 py-3 border-b border-[#E5E5EA]">
            <span className="font-semibold text-sm text-foreground">
              Notifications
              {unreadCount > 0 && (
                <span className="ml-2 bg-destructive text-white text-[10px] font-bold rounded-full px-1.5 py-0.5 leading-none">
                  {unreadCount}
                </span>
              )}
            </span>
            {notifications.length > 0 && (
              <button
                onClick={onMarkAllRead}
                className="flex items-center gap-1 text-xs text-primary hover:text-primary/80 transition-colors font-medium"
                data-testid="btn-mark-all-read"
              >
                <CheckCheck className="w-3.5 h-3.5" />
                Mark all read
              </button>
            )}
          </div>

          {/* Notification list */}
          <div className="max-h-[400px] overflow-y-auto">
            {notifications.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-10 text-muted-foreground gap-2">
                <Bell className="w-8 h-8 opacity-20" />
                <span className="text-sm">No notifications</span>
              </div>
            ) : (
              notifications.map(n => (
                <NotificationItem
                  key={n.id}
                  notification={n}
                  onDismiss={onDismiss}
                  onSelect={caseId => {
                    onSelectCase(caseId);
                    onClose();
                  }}
                />
              ))
            )}
          </div>

          {/* Footer */}
          {notifications.length > 0 && (
            <div className="border-t border-[#E5E5EA] px-4 py-2 text-[11px] text-muted-foreground text-center">
              Alerts clear on logout · Target warnings only
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function NotificationItem({
  notification: n,
  onDismiss,
  onSelect,
}: {
  notification: SlaNotification;
  onDismiss: (id: string) => void;
  onSelect: (caseId: string) => void;
}) {
  const Icon = n.severity === "critical" ? AlertOctagon : AlertTriangle;
  const iconCls =
    n.severity === "critical"
      ? "text-destructive"
      : "text-[#FF9500]";
  const bgCls = n.isRead
    ? "bg-white hover:bg-[#F7F7F9]"
    : "bg-[#FFF8F0] hover:bg-[#FFF3E0]";

  return (
    <div
      className={`flex items-start gap-3 px-4 py-3 border-b border-[#F0F0F5] transition-colors ${bgCls}`}
      data-testid={`notification-${n.id}`}
    >
      {/* Severity icon */}
      <div className="shrink-0 mt-0.5">
        <Icon className={`w-4 h-4 ${iconCls}`} />
      </div>

      {/* Content */}
      <button
        className="flex-1 text-left min-w-0"
        onClick={() => onSelect(n.caseId)}
        data-testid={`notification-link-${n.caseId}`}
      >
        <div className="flex items-baseline justify-between gap-2 mb-0.5">
          <span className="text-xs font-bold text-foreground">{n.caseId}</span>
          <span className="text-[10px] text-muted-foreground shrink-0">
            {formatNotificationTime(n.createdAt)}
          </span>
        </div>
        <div className="text-xs text-foreground/80 truncate mb-0.5">
          {n.caseTitle}
        </div>
        <div className={`text-[11px] font-medium ${iconCls}`}>
          {n.message}
        </div>
        {!n.isRead && (
          <span className="inline-block mt-1 w-1.5 h-1.5 rounded-full bg-[#FF9500]" />
        )}
      </button>

      {/* Dismiss */}
      <button
        onClick={() => onDismiss(n.id)}
        className="shrink-0 mt-0.5 text-muted-foreground hover:text-foreground transition-colors p-0.5 rounded"
        data-testid={`btn-dismiss-${n.id}`}
        aria-label="Dismiss notification"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}
