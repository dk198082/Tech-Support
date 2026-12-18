import { useState } from "react";
import { LEGACY_COMMUNICATION_UI } from "@workspace/case-companion-ui";
import { CommunicationHandover } from "./CommunicationHandover";
import { MicrosoftAccountStatusDot, MicrosoftConnectionMenuSection } from "./MicrosoftAccountStatus";
import { OutlookReplyButton } from "./OutlookReplyButton";
import { isOutlookWorkspace } from "../lib/outlook-workspace";
import {
  Wrench, ChevronDown,
  Mail, MessageSquare, Phone, BookOpen, CheckCircle, BarChart2, LogOut, Inbox,
  FileText, RotateCcw, Home, Menu, Building2,
} from "lucide-react";
import { toast } from "sonner";
import { Avatar, AvatarFallback } from "./ui/avatar";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";
import type { CrmSourceInfo, GraphStatusInfo, AuthUser } from "@workspace/api-client-react";
import { NotificationPanel } from "./NotificationPanel";
import type { SlaNotification } from "../lib/notifications";
import type { QueuedKBArticle } from "../App";

const SHOW_DASHBOARD = true;

function userInitials(user: AuthUser): string {
  const f = user.firstName?.[0] ?? "";
  const l = user.lastName?.[0] ?? "";
  return (f + l).toUpperCase() || (user.email?.[0] ?? "?").toUpperCase();
}

function userDisplayName(user: AuthUser): string {
  const full = [user.firstName, user.lastName].filter(Boolean).join(" ");
  return full || user.email || "Agent";
}

export function NavBar({
  notifications,
  onDismissNotification,
  onMarkAllRead,
  onSelectCase,
  user,
  agentName: agentNameProp,
  onLogout,
  kbQueue = [],
  kbLastAttempted = {},
  onRetryKbQueue,
  onReplyEmail,
  onTeamsChat,
  onFindInKb,
  onResolveClick,
  triagePendingCount,
  onOpenTriage,
  personalInboxUnreadCount,
  onOpenPersonalInbox,
  isAccountsReport,
  onOpenAccountsReport,
  isDashboard,
  onToggleDashboard,
  isTriageInbox,
  isPersonalInbox,
  hasOpenCase = false,
  isHome,
  onGoHome,
  onOpenQuickStepsSettings,
  viewedCaseId,
  // kept for call-site compatibility
  crmSource: _crmSource,
  graphStatus: _graphStatus,
  onSelectTab: _onSelectTab,
  teamsOpen: _teamsOpen,
}: {
  /** @deprecated — Live badges removed; kept so existing call-sites compile */
  crmSource?: CrmSourceInfo;
  /** @deprecated — Live badges removed; kept so existing call-sites compile */
  graphStatus?: GraphStatusInfo;
  notifications?: SlaNotification[];
  onDismissNotification?: (id: string) => void;
  onMarkAllRead?: () => void;
  onSelectCase?: (caseId: string) => void;
  user?: AuthUser | null;
  /** Display name override — used when `user` is not available */
  agentName?: string;
  onLogout?: () => void;
  /** True when the shared support inbox is the active view. */
  isTriageInbox?: boolean;
  /** True when the personal inbox is the active view. */
  isPersonalInbox?: boolean;
  /** True only when a case workspace is actively open. */
  hasOpenCase?: boolean;
  /** @deprecated — kept for call-site compatibility. */
  isDashboard?: boolean;
  /** @deprecated — kept for call-site compatibility. */
  onToggleDashboard?: () => void;
  kbQueue?: QueuedKBArticle[];
  kbLastAttempted?: Record<string, string>;
  onRetryKbQueue?: () => void;
  /** @deprecated — Live badges removed; kept so existing call-sites compile */
  onSelectTab?: (tab: "email" | "teams" | "kb") => void;
  /** @deprecated — Live badges removed; kept so existing call-sites compile */
  teamsOpen?: boolean;
  /** Open the Email compose panel */
  onReplyEmail?: () => void;
  /** Open the Teams chat panel */
  onTeamsChat?: () => void;
  /** Open the Knowledge Base search pane */
  onFindInKb?: (query?: string) => void;
  /** Open the Resolve flow */
  onResolveClick?: () => void;
  /** @deprecated — Triage is now in the Case Queue Inbox tab; kept for call-site compat */
  triagePendingCount?: number;
  /** @deprecated — Triage is now in the Case Queue Inbox tab; kept for call-site compat */
  onOpenTriage?: () => void;
  /** Outlook Inbox unread count for the signed-in agent. */
  personalInboxUnreadCount?: number;
  /** Open the signed-in agent's personal email inbox. */
  onOpenPersonalInbox?: () => void;
  /** True when the Customer Accounts report is active. */
  isAccountsReport?: boolean;
  /** Open the Customer Accounts report. */
  onOpenAccountsReport?: () => void;
  /** True when the home screen is the active view (highlights the Home button). */
  isHome?: boolean;
  /** Navigate back to the home screen. */
  onGoHome?: () => void;
  /** Open Quick Steps settings */
  onOpenQuickStepsSettings?: () => void;
  /** Case currently displayed; the Outlook reply action only shows when it matches the selected email's case. */
  viewedCaseId?: string | null;
}) {
  if (!LEGACY_COMMUNICATION_UI) {
    onOpenTriage = undefined;
    onOpenPersonalInbox = undefined;
    onOpenQuickStepsSettings = undefined;
  }
  const [notifOpen, setNotifOpen] = useState(false);
  const [kbPopoverOpen, setKbPopoverOpen] = useState(false);
  const [compactNavOpen, setCompactNavOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const activeTabLabel = isTriageInbox
    ? "Tech Support Inbox"
    : isPersonalInbox
      ? "Personal Email Inbox"
      : isAccountsReport
        ? "Customer Lookup"
      : isDashboard
        ? "Metrics Dashboard"
        : "Home";
  return (
    <nav className={(isOutlookWorkspace() ? "min-h-[56px] flex-wrap gap-y-1 py-1 " : "h-[56px] ") + "w-full overflow-visible bg-[#1E2761] flex items-center justify-between px-4 shrink-0 text-white shadow-sm z-[10000] relative"}>
      <div className={"min-w-0 flex-1 flex items-center gap-3 " + (isOutlookWorkspace() ? "flex-wrap gap-y-1" : "flex-nowrap overflow-hidden")}>
        <div className="flex shrink-0 items-center gap-2" aria-label="TechDesk">
          <Wrench className="w-5 h-5 text-white" />
          <span className="font-bold text-lg tracking-tight">TechDesk</span>
        </div>
        {onGoHome && (
          <button
            type="button"
            onClick={onGoHome}
            className={
              "hidden xl:flex shrink-0 items-center gap-1.5 whitespace-nowrap text-sm font-medium rounded-md px-2.5 py-1.5 transition-colors " +
              (isHome
                ? "bg-white/20 text-white"
                : "text-white/70 hover:bg-white/10 hover:text-white")
            }
            data-testid="button-nav-home"
            title="Go to home screen"
          >
            <Home className="w-3.5 h-3.5" />
            <span>Home</span>
          </button>
        )}
        {onOpenTriage && (
          <button
            type="button"
            onClick={onOpenTriage}
            className={
              "hidden xl:flex shrink-0 items-center gap-1.5 whitespace-nowrap text-sm font-medium rounded-md px-2.5 py-1.5 transition-colors " +
              (isTriageInbox
                ? "bg-white/20 text-white"
                : "text-white/70 hover:bg-white/10 hover:text-white")
            }
            data-testid="button-nav-tech-support-inbox"
            title="Open Tech Support Inbox"
          >
            <Inbox className="w-3.5 h-3.5" />
            <span>Tech Support Inbox</span>
            <span
              className="min-w-5 rounded-full px-1.5 py-0.5 text-center text-[10px] font-bold leading-none bg-amber-400 text-amber-950"
              aria-label={`${triagePendingCount ?? 0} emails pending triage`}
              title={`${triagePendingCount ?? 0} emails awaiting a Create Case or Reject decision`}
              data-testid="badge-support-pending-triage"
            >
              {triagePendingCount ?? 0} pending
            </span>
          </button>
        )}
        {onOpenPersonalInbox && (
          <button
            type="button"
            onClick={onOpenPersonalInbox}
            className={
              "hidden xl:flex shrink-0 items-center gap-1.5 whitespace-nowrap text-sm font-medium rounded-md px-2.5 py-1.5 transition-colors " +
              (isPersonalInbox
                ? "bg-white/20 text-white"
                : "text-white/70 hover:bg-white/10 hover:text-white")
            }
            data-testid="button-nav-personal-email-inbox"
            title="Open your personal email inbox"
          >
            <Mail className="w-3.5 h-3.5" />
            <span>Personal Email Inbox</span>
            {(personalInboxUnreadCount ?? 0) > 0 && (
              <span
                className="min-w-5 rounded-full bg-sky-200 px-1.5 py-0.5 text-center text-[10px] font-bold leading-none text-sky-950"
                aria-label={`${personalInboxUnreadCount} unread messages in Outlook Inbox`}
                title={`${personalInboxUnreadCount} unread messages in your Outlook Inbox`}
                data-testid="badge-personal-inbox-unread"
              >
                {personalInboxUnreadCount}
              </span>
            )}
          </button>
        )}
        {onOpenAccountsReport && (
          <button
            type="button"
            onClick={onOpenAccountsReport}
            className={
              "hidden xl:flex shrink-0 items-center gap-1.5 whitespace-nowrap text-sm font-medium rounded-md px-2.5 py-1.5 transition-colors " +
              (isAccountsReport
                ? "bg-white/20 text-white"
                : "text-white/70 hover:bg-white/10 hover:text-white")
            }
            data-testid="button-nav-customer-accounts"
            title="Open Customer Lookup"
          >
            <Building2 className="w-3.5 h-3.5" />
            <span>Customer Lookup</span>
          </button>
        )}
        {SHOW_DASHBOARD && (
          <button
            type="button"
            onClick={onToggleDashboard}
            className={
              "hidden xl:flex shrink-0 items-center gap-1.5 whitespace-nowrap text-sm font-medium rounded-md px-2.5 py-1.5 transition-colors " +
              (isDashboard
                ? "bg-white/20 text-white"
                : "text-white/70 hover:bg-white/10 hover:text-white")
            }
            data-testid="link-dashboard"
          >
            <BarChart2 className="w-3.5 h-3.5" />
            <span>Metrics Dashboard</span>
          </button>
        )}

        <Popover open={compactNavOpen} onOpenChange={setCompactNavOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="xl:hidden flex shrink-0 items-center gap-1.5 rounded-md bg-white/10 px-2.5 py-1.5 text-sm font-medium text-white hover:bg-white/20"
              data-testid="button-compact-navigation"
              aria-label={`Current tab: ${activeTabLabel}. Open navigation`}
            >
              <Menu className="w-4 h-4" />
              <span className="hidden sm:inline whitespace-nowrap">{activeTabLabel}</span>
              <ChevronDown className="hidden sm:block w-3.5 h-3.5 text-white/70" />
            </button>
          </PopoverTrigger>
          <PopoverContent
            align="start"
            sideOffset={8}
            className="w-56 p-2"
            data-testid="compact-navigation-menu"
          >
            <div className="flex flex-col gap-1">
              {onGoHome && (
                <button
                  type="button"
                  onClick={() => { onGoHome(); setCompactNavOpen(false); }}
                  className={"flex items-center gap-2 rounded-md px-3 py-2 text-sm text-left hover:bg-muted " + (isHome ? "bg-muted font-medium" : "")}
                  data-testid="button-compact-nav-home"
                >
                  <Home className="w-4 h-4" />
                  Home
                </button>
              )}
              {onOpenTriage && (
                <button
                  type="button"
                  onClick={() => { onOpenTriage(); setCompactNavOpen(false); }}
                  className={"flex items-center gap-2 rounded-md px-3 py-2 text-sm text-left hover:bg-muted " + (isTriageInbox ? "bg-muted font-medium" : "")}
                  data-testid="button-compact-nav-tech-support-inbox"
                >
                  <Inbox className="w-4 h-4" />
                  Tech Support Inbox
                </button>
              )}
              {onOpenPersonalInbox && (
                <button
                  type="button"
                  onClick={() => { onOpenPersonalInbox(); setCompactNavOpen(false); }}
                  className={"flex items-center gap-2 rounded-md px-3 py-2 text-sm text-left hover:bg-muted " + (isPersonalInbox ? "bg-muted font-medium" : "")}
                  data-testid="button-compact-nav-personal-email-inbox"
                >
                  <Mail className="w-4 h-4" />
                  Personal Email Inbox
                </button>
              )}
              {onOpenAccountsReport && (
                <button
                  type="button"
                  onClick={() => { onOpenAccountsReport(); setCompactNavOpen(false); }}
                  className={"flex items-center gap-2 rounded-md px-3 py-2 text-sm text-left hover:bg-muted " + (isAccountsReport ? "bg-muted font-medium" : "")}
                  data-testid="button-compact-nav-customer-accounts"
                >
                  <Building2 className="w-4 h-4" />
                  Customer Lookup
                </button>
              )}
              {SHOW_DASHBOARD && onToggleDashboard && (
                <button
                  type="button"
                  onClick={() => { onToggleDashboard(); setCompactNavOpen(false); }}
                  className={"flex items-center gap-2 rounded-md px-3 py-2 text-sm text-left hover:bg-muted " + (isDashboard ? "bg-muted font-medium" : "")}
                  data-testid="button-compact-nav-dashboard"
                >
                  <BarChart2 className="w-4 h-4" />
                  Metrics Dashboard
                </button>
              )}
              {hasOpenCase && <div className="my-1 border-t" />}
              {hasOpenCase && (
                <>
              <span className="px-3 py-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Case actions
              </span>
              {LEGACY_COMMUNICATION_UI && <><button
                type="button"
                onClick={() => { onReplyEmail?.(); setCompactNavOpen(false); }}
                className="flex items-center gap-2 rounded-md px-3 py-2 text-sm text-left hover:bg-muted"
                data-testid="button-compact-nav-email"
              >
                <Mail className="w-4 h-4" />
                Email
              </button>
              <button
                type="button"
                onClick={() => { onTeamsChat?.(); setCompactNavOpen(false); }}
                className="flex items-center gap-2 rounded-md px-3 py-2 text-sm text-left hover:bg-muted"
                data-testid="button-compact-nav-teams"
              >
                <MessageSquare className="w-4 h-4" />
                Teams
              </button>
              <button
                type="button"
                onClick={() => { toast.info("Initiating call…", { description: "Call feature coming soon.", duration: 2500 }); setCompactNavOpen(false); }}
                className="flex items-center gap-2 rounded-md px-3 py-2 text-sm text-left hover:bg-muted"
                data-testid="button-compact-nav-call"
              >
                <Phone className="w-4 h-4" />
                Call
              </button>
              </>}
              <button
                type="button"
                onClick={() => { onFindInKb?.(); setCompactNavOpen(false); }}
                className="flex items-center gap-2 rounded-md px-3 py-2 text-sm text-left hover:bg-muted"
                data-testid="button-compact-nav-knowledge-base"
              >
                <BookOpen className="w-4 h-4" />
                Knowledge Base
              </button>
              <button
                type="button"
                onClick={() => { onResolveClick?.(); setCompactNavOpen(false); }}
                className="flex items-center gap-2 rounded-md px-3 py-2 text-sm text-left text-green-700 hover:bg-green-50"
                data-testid="button-compact-nav-resolve"
              >
                <CheckCircle className="w-4 h-4" />
                Resolve
              </button>
                </>
              )}
            </div>
          </PopoverContent>
        </Popover>
        {hasOpenCase && <OutlookReplyButton viewedCaseId={viewedCaseId} />}
      </div>

      <div className="flex shrink-0 items-center gap-2">
        {/* KB queue indicator — amber badge when articles are pending retry */}
        {kbQueue.length > 0 && (
          <Popover open={kbPopoverOpen} onOpenChange={setKbPopoverOpen}>
            <PopoverTrigger asChild>
              <button
                className="relative flex items-center gap-1.5 text-xs font-medium bg-amber-500/20 hover:bg-amber-500/30 transition-colors rounded-md px-2.5 py-1.5"
                data-testid="button-kb-queue"
                title={`${kbQueue.length} KB article${kbQueue.length === 1 ? "" : "s"} pending retry`}
              >
                <FileText className="w-3.5 h-3.5 text-amber-300" />
                <span className="text-amber-200">KB Queue</span>
                <span className="ml-1 rounded-full px-1.5 py-0.5 text-[10px] font-bold leading-none bg-amber-400/90 text-amber-950">
                  {kbQueue.length}
                </span>
              </button>
            </PopoverTrigger>
            <PopoverContent
              align="end"
              sideOffset={8}
              className="w-80 p-0 overflow-hidden"
              data-testid="kb-queue-popover"
            >
              <div className="flex items-center justify-between px-4 py-3 border-b bg-muted/40">
                <span className="text-sm font-semibold">Pending KB Articles</span>
                <button
                  onClick={() => { onRetryKbQueue?.(); setKbPopoverOpen(false); }}
                  className="flex items-center gap-1.5 text-xs font-medium text-primary hover:text-primary/80 transition-colors"
                  data-testid="button-retry-kb-queue"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Retry all
                </button>
              </div>
              <ul className="divide-y max-h-64 overflow-y-auto">
                {kbQueue.map(article => (
                  <li key={article.caseId} className="px-4 py-3 flex flex-col gap-0.5">
                    <span className="text-sm font-medium leading-snug line-clamp-2">
                      {article.caseTitle}
                    </span>
                    {kbLastAttempted[article.caseId] ? (
                      <span className="text-[11px] text-muted-foreground">
                        Last attempted: {kbLastAttempted[article.caseId]}
                      </span>
                    ) : (
                      <span className="text-[11px] text-muted-foreground">Awaiting retry</span>
                    )}
                  </li>
                ))}
              </ul>
            </PopoverContent>
          </Popover>
        )}

        {/* Notification bell — wired to real Target alerts */}
        <NotificationPanel
          notifications={notifications ?? []}
          open={notifOpen}
          onToggle={() => setNotifOpen(v => !v)}
          onClose={() => setNotifOpen(false)}
          onDismiss={id => onDismissNotification?.(id)}
          onMarkAllRead={() => onMarkAllRead?.()}
          onSelectCase={caseId => onSelectCase?.(caseId)}
        />

        {/* Profile / user */}
        {(onLogout || onOpenQuickStepsSettings) ? (
          <Popover open={profileOpen} onOpenChange={setProfileOpen}>
            <PopoverTrigger asChild>
              <button
                type="button"
                className="flex items-center gap-2 cursor-pointer hover:bg-white/10 p-1.5 pr-2 rounded-md transition-colors"
                data-testid="button-user-profile"
                aria-label="Open user menu"
                aria-expanded={profileOpen}
              >
                <span className="relative inline-flex">
                  <Avatar className="w-8 h-8 border border-white/20">
                    {user?.profileImageUrl ? (
                      <img
                        src={user.profileImageUrl}
                        alt=""
                        className="w-full h-full object-cover rounded-full"
                      />
                    ) : (
                      <AvatarFallback className="bg-primary text-xs text-white">
                        {user
                          ? userInitials(user)
                          : agentNameProp
                            ? agentNameProp
                                .split(" ")
                                .map(w => w[0])
                                .join("")
                                .toUpperCase()
                                .slice(0, 2)
                            : "JM"}
                      </AvatarFallback>
                    )}
                  </Avatar>
                  <MicrosoftAccountStatusDot />
                </span>
                <span className="hidden xl:inline text-sm font-medium">
                  {user ? userDisplayName(user) : agentNameProp ?? "J. Martinez"}
                </span>
                <ChevronDown className="hidden xl:block w-4 h-4 text-white/70" />
              </button>
            </PopoverTrigger>
            <PopoverContent
              align="end"
              sideOffset={4}
              className="z-[10010] w-64 overflow-hidden rounded-lg p-0"
              data-testid="user-profile-menu"
            >
              <MicrosoftConnectionMenuSection />
              {!LEGACY_COMMUNICATION_UI && <CommunicationHandover />}
              {onOpenQuickStepsSettings && (
                <button
                  type="button"
                  onClick={() => {
                    setProfileOpen(false);
                    onOpenQuickStepsSettings();
                  }}
                  className="w-full flex items-center gap-2 px-3 py-2.5 text-sm hover:bg-muted rounded-t-lg transition-colors text-left"
                >
                  <Wrench className="w-4 h-4 text-muted-foreground" />
                  Quick Steps Settings
                </button>
              )}
              {onLogout && (
                <button
                  type="button"
                  onClick={() => {
                    setProfileOpen(false);
                    onLogout();
                  }}
                  className={`w-full flex items-center gap-2 px-3 py-2.5 text-sm hover:bg-muted transition-colors text-left ${onOpenQuickStepsSettings ? "rounded-b-lg border-t" : "rounded-lg"}`}
                  data-testid="button-logout"
                >
                  <LogOut className="w-4 h-4 text-muted-foreground" />
                  Log out
                </button>
              )}
            </PopoverContent>
          </Popover>
        ) : (
          <div className="flex items-center gap-2 p-1.5 pr-2" data-testid="button-user-profile">
            <Avatar className="w-8 h-8 border border-white/20">
              {user?.profileImageUrl ? (
                <img
                  src={user.profileImageUrl}
                  alt=""
                  className="w-full h-full object-cover rounded-full"
                />
              ) : (
                <AvatarFallback className="bg-primary text-xs text-white">
                  {user
                    ? userInitials(user)
                    : agentNameProp
                      ? agentNameProp
                          .split(" ")
                          .map(w => w[0])
                          .join("")
                          .toUpperCase()
                          .slice(0, 2)
                      : "JM"}
                </AvatarFallback>
              )}
            </Avatar>
            <span className="hidden xl:inline text-sm font-medium">
              {user ? userDisplayName(user) : agentNameProp ?? "J. Martinez"}
            </span>
            <ChevronDown className="hidden xl:block w-4 h-4 text-white/70" />
          </div>
        )}
      </div>
    </nav>
  );
}
