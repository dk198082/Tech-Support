/**
 * HomeScreen.tsx
 *
 * Landing view of the cockpit. Shows at-a-glance stats (my cases, unassigned,
 * Target risk, and quick lists of My Cases and Unassigned cases. Selecting a
 * case navigates into the case cockpit view; the Tech Support Inbox is opened
 * from the top navigation.
 */

import { useState, useMemo, useCallback } from "react";
import {
  Users, AlertTriangle, Briefcase, Plus, List, RotateCcw,
} from "lucide-react";
import { Case, Status } from "../lib/types";
import { isCaseAssignedToAgent, isCaseOwnedByAgent } from "../lib/caseQueue";
import { resolveGreetingFirstName } from "../lib/agentIdentity";
import { HomeCaseTable } from "./HomeCaseTable";

/* ── Home section button ───────────────────────────────────── */

function StatCard({
  label, value, icon: Icon, accent, testId, active, onClick, role,
}: {
  label: string;
  value: number;
  icon: typeof Briefcase;
  accent: string;
  testId: string;
  active: boolean;
  onClick: () => void;
  role?: "tab";
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      role={role}
      aria-pressed={active}
      aria-selected={role === "tab" ? active : undefined}
      data-testid={testId}
      className={`relative flex items-center gap-4 text-left bg-white px-5 py-4 min-h-[92px] transition-colors border-r border-[#E5E5EA] last:border-r-0 ${
        active
          ? "bg-[#F2F5FF] text-[#1E2761] after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:bg-[#1E2761]"
          : "hover:bg-[#FAFAFC]"
      }`}
    >
      <div
        className="w-12 h-12 rounded-lg flex items-center justify-center shrink-0"
        style={{ backgroundColor: `${accent}18` }}
      >
        <Icon className="w-6 h-6" style={{ color: accent }} />
      </div>
      <div className="min-w-0">
        <p className="text-3xl font-bold leading-tight text-foreground">{value}</p>
        <p className="text-sm font-medium text-muted-foreground truncate">{label}</p>
      </div>
    </button>
  );
}

/* ── Component ─────────────────────────────────────────────── */

export function HomeScreen({
  cases,
  statuses,
  agentName,
  agentIdentity,
  graphConnected: _graphConnected,
  onSelectCase,
  onNewCase,
  onCaseCreated: _onCaseCreated,
}: {
  cases: Case[];
  statuses: Record<string, Status>;
  agentName: string;
  /** Canonical Entra email used for case ownership and assignee matching. */
  agentIdentity?: string;
  /** @deprecated Kept for compatibility with existing parent/test call sites. */
  graphConnected?: boolean;
  onSelectCase: (caseId: string) => void;
  onNewCase: () => void;
  /** @deprecated Inbox actions now live in Tech Support Inbox. */
  onCaseCreated?: (caseId: string) => void;
}) {
  const [activeSection, setActiveSection] = useState<"owned" | "assigned" | "unassigned" | "target" | "all">("owned");
  const [clearGridRequest, setClearGridRequest] = useState(0);
  const queueIdentity = agentIdentity ?? agentName;

  /* ── Case buckets ── */
  const liveStatus = useCallback(
    (c: Case): Status => statuses[c.id] ?? c.status,
    [statuses],
  );

  const ownedCases = useMemo(
    () => cases.filter(c => liveStatus(c) !== "Closed" && isCaseOwnedByAgent(c, queueIdentity)),
    [cases, queueIdentity, liveStatus],
  );
  const assignedCases = useMemo(
    () => cases.filter(c => liveStatus(c) !== "Closed" && isCaseAssignedToAgent(c, queueIdentity)),
    [cases, queueIdentity, liveStatus],
  );
  const unassigned = useMemo(
    () => cases.filter(c => liveStatus(c) !== "Closed" && c.owner === "Unassigned"),
    [cases, liveStatus],
  );
  const slaRisk = useMemo(
    () => cases.filter(c => liveStatus(c) !== "Closed" && c.slaSecondsRemaining < 2 * 3600),
    [cases, liveStatus],
  );
  const allCases = cases;

  const activeCaseSection = activeSection === "owned"
    ? {
        title: "Assigned Cases",
        icon: Briefcase,
        accent: "#1E2761",
        cases: ownedCases,
        emptyMessage: "No open cases assigned to you 🎉",
        testId: "home-owned-cases-list",
      }
    : activeSection === "assigned"
      ? {
          title: "My Next Actions",
          icon: Briefcase,
          accent: "#007AFF",
          cases: assignedCases,
          emptyMessage: "No open next actions assigned to you 🎉",
          testId: "home-assigned-cases-list",
        }
    : activeSection === "unassigned"
      ? {
          title: "Unassigned Cases",
          icon: Users,
          accent: "#FF9500",
          cases: unassigned,
          emptyMessage: "No unassigned cases",
          testId: "home-unassigned-list",
        }
      : activeSection === "target"
        ? {
            title: "Target at Risk",
            icon: AlertTriangle,
            accent: "#FF3B30",
            cases: slaRisk,
            emptyMessage: "No cases at target risk",
            testId: "home-target-risk-list",
          }
        : {
            title: "All Cases",
            icon: List,
            accent: "#5856D6",
            cases: allCases,
            emptyMessage: "No cases found",
            testId: "home-all-cases-list",
          };

  const firstName = resolveGreetingFirstName(agentName, agentIdentity);

  return (
    <div className="td-home flex-1 overflow-y-auto bg-[#F2F2F7]" data-testid="home-screen">
      <div className="w-full px-4 sm:px-6 lg:px-8 py-6">
        {/* Greeting */}
        <div className="td-home-greeting flex items-center justify-between mb-5">
          <div>
            <h1 className="text-2xl font-bold text-[#1E2761]">Welcome back, {firstName}</h1>
            <p className="text-base text-muted-foreground">Here's what needs your attention today.</p>
          </div>
          <button
            onClick={onNewCase}
            data-testid="home-btn-new-case"
            className="flex items-center gap-2 text-base font-medium bg-[#1E2761] hover:bg-[#2A3575] text-white px-5 py-2.5 rounded-lg transition-colors shadow-sm"
          >
            <Plus className="w-4 h-4" />
            New Case
          </button>
        </div>

        {/* Spreadsheet-style section filters */}
        <div
          className="td-home-filters grid grid-cols-2 lg:grid-cols-5 bg-white border border-[#D6DCE8] rounded-lg overflow-hidden mb-6"
          role="tablist"
          aria-label="Filter home screen"
          data-testid="home-section-filters"
        >
          <StatCard
            label="Assigned Cases"
            value={ownedCases.length}
            icon={Briefcase}
            accent="#1E2761"
            testId="home-stat-owned-cases"
            active={activeSection === "owned"}
            onClick={() => setActiveSection("owned")}
            role="tab"
          />
          <StatCard
            label="My Next Actions"
            value={assignedCases.length}
            icon={Briefcase}
            accent="#007AFF"
            testId="home-stat-assigned-cases"
            active={activeSection === "assigned"}
            onClick={() => setActiveSection("assigned")}
            role="tab"
          />
          <StatCard
            label="Unassigned Cases"
            value={unassigned.length}
            icon={Users}
            accent="#FF9500"
            testId="home-stat-unassigned"
            active={activeSection === "unassigned"}
            onClick={() => setActiveSection("unassigned")}
            role="tab"
          />
          <StatCard
            label="Target at Risk (< 2h)"
            value={slaRisk.length}
            icon={AlertTriangle}
            accent="#FF3B30"
            testId="home-stat-sla"
            active={activeSection === "target"}
            onClick={() => setActiveSection("target")}
            role="tab"
          />
          <StatCard
            label="All Cases"
            value={allCases.length}
            icon={List}
            accent="#5856D6"
            testId="home-stat-all-cases"
            active={activeSection === "all"}
            onClick={() => setActiveSection("all")}
            role="tab"
          />
        </div>

        {/* Selected section */}
        <div className="grid grid-cols-1 gap-5 items-start">
          <section className="bg-white rounded-xl border border-[#E5E5EA] shadow-sm overflow-hidden">
              <header className="td-home-toolbar flex items-center justify-between gap-4 px-4 py-3 border-b border-[#E5E5EA] bg-[#FAFAFC]">
                <h2 className="text-base font-semibold text-[#1E2761] flex items-center gap-2 min-w-0">
                  <activeCaseSection.icon className="w-5 h-5 shrink-0" style={{ color: activeCaseSection.accent }} />
                  <span className="truncate">{activeCaseSection.title}</span>
                  <span
                    className="text-xs font-bold rounded-full px-2.5 py-0.5 shrink-0"
                    style={{ color: activeCaseSection.accent, backgroundColor: `${activeCaseSection.accent}18` }}
                  >
                    {activeCaseSection.cases.length}
                  </span>
                </h2>
                <button
                  type="button"
                  onClick={() => setClearGridRequest(request => request + 1)}
                  data-testid="home-btn-clear-filters"
                  title="Clear all case filters and restore the default sort"
                  className="flex items-center gap-2 shrink-0 text-sm font-medium text-muted-foreground hover:text-[#1E2761] hover:bg-[#E8EEFF] px-3 py-1.5 rounded-md transition-colors"
                >
                  <RotateCcw className="w-4 h-4" />
                  Clear filters
                </button>
              </header>
              <HomeCaseTable
                cases={activeCaseSection.cases}
                liveStatus={liveStatus}
                onSelectCase={onSelectCase}
                testId={activeCaseSection.testId}
                emptyMessage={activeCaseSection.emptyMessage}
                resetSignal={clearGridRequest}
              />
          </section>

        </div>
      </div>
    </div>
  );
}
