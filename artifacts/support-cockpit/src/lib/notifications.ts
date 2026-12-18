export type NotificationSeverity = "warning" | "critical";

export interface SlaNotification {
  id: string;
  caseId: string;
  caseTitle: string;
  message: string;
  severity: NotificationSeverity;
  createdAt: string; // ISO string
  isRead: boolean;
}

const STORAGE_KEY = "cockpit:notifications";

export function loadNotifications(): SlaNotification[] {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (raw) {
      const notifications = JSON.parse(raw) as SlaNotification[];
      // Migrate alerts created before the terminology change so an existing
      // session does not continue showing the retired label.
      return notifications.map(notification => ({
        ...notification,
        message: notification.message.replace(/\bSLA\b/g, "Target"),
      }));
    }
  } catch { /* ignore */ }
  return [];
}

export function saveNotifications(notifications: SlaNotification[]): void {
  try {
    if (notifications.length === 0) sessionStorage.removeItem(STORAGE_KEY);
    else sessionStorage.setItem(STORAGE_KEY, JSON.stringify(notifications));
  } catch { /* ignore */ }
}

export function clearNotifications(): void {
  try { sessionStorage.removeItem(STORAGE_KEY); } catch { /* ignore */ }
}

export function formatNotificationTime(isoString: string): string {
  try {
    const d = new Date(isoString);
    return d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", hour12: true });
  } catch {
    return "";
  }
}
