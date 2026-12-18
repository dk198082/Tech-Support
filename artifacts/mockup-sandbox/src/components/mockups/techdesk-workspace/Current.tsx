import { useState } from "react";
import {
  Activity, AlertCircle, ArrowDown, BookOpen, Building2, CalendarClock,
  Check, ChevronDown, ChevronLeft, ChevronRight, Clock3, FileText, GitBranch,
  Lightbulb, ListChecks, Mail, MessageSquare, Paperclip, Search, Sparkles,
  UserRound, Wrench,
} from "lucide-react";
import "./_group.css";

const tabs = [
  { id: "summary", label: "Summary", Icon: Activity, color: "#3478F6" },
  { id: "log", label: "Case Log", Icon: ListChecks, color: "#8E5CF6" },
  { id: "email", label: "Emails", Icon: Mail, color: "#0A9F78" },
  { id: "attachments", label: "Attachments", Icon: Paperclip, color: "#D99000" },
  { id: "teams", label: "Teams", Icon: MessageSquare, color: "#3478F6" },
  { id: "related", label: "Related Cases", Icon: GitBranch, color: "#0B8F9C" },
  { id: "resolution", label: "Suggested Resolution", Icon: Lightbulb, color: "#D14D72" },
];

const steps = ["New", "In Progress", "Solution", "Pending", "Closed"];

export function Current() {
  const [queue, setQueue] = useState<"assigned" | "next">("assigned");
  const [activeTab, setActiveTab] = useState("summary");

  return (
    <div className="techdesk-current min-h-screen bg-white">
      {/* Static NavBar framing the App.tsx case-view composition */}
      <header className="relative z-[10000] flex h-[56px] w-full shrink-0 items-center justify-between overflow-visible bg-[#1E2761] px-4 text-white shadow-sm">
        <div className="flex min-w-0 flex-1 items-center gap-3 overflow-hidden">
          <div className="flex shrink-0 items-center gap-2" aria-label="TechDesk">
            <Wrench className="h-5 w-5 text-white" />
            <span className="text-lg font-bold tracking-tight">TechDesk</span>
          </div>
          <button className="hidden shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1.5 text-sm font-medium text-white/70 xl:flex">
            <Building2 className="h-3.5 w-3.5" /> Home
          </button>
          <button className="hidden shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1.5 text-sm font-medium text-white/70 xl:flex">
            <Building2 className="h-3.5 w-3.5" /> Customer Lookup
          </button>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <button className="hidden items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium text-white/80 xl:flex"><Mail className="h-3.5 w-3.5" />Email</button>
          <button className="hidden items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium text-white/80 xl:flex"><MessageSquare className="h-3.5 w-3.5" />Teams</button>
          <button className="hidden items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium text-white/80 xl:flex"><BookOpen className="h-3.5 w-3.5" />Knowledge Base</button>
          <button className="hidden items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-semibold text-green-200 xl:flex"><Check className="h-3.5 w-3.5" />Resolve</button>
          <div className="ml-2 flex h-8 w-8 items-center justify-center rounded-full bg-white/15 text-xs font-bold text-white">JM</div>
          <span className="hidden text-sm font-semibold text-white sm:inline">J. Martinez</span>
          <ChevronDown className="h-4 w-4 text-white/70" />
        </div>
      </header>

      <main className="flex h-[calc(100vh-56px)] min-h-[620px] overflow-hidden">
        {/* MyCasesList: actual pane colors, spacing and queue tabs from source */}
        <aside className="relative flex w-[320px] shrink-0 flex-col border-r border-[#E5E5EA] bg-[#F0F2F5]">
          <div className="flex shrink-0 items-center justify-between px-4 pb-2 pt-3">
            <div className="flex items-center gap-2">
              <button className="flex h-9 w-9 items-center justify-center rounded-md text-[#1E2761]">
                <ChevronLeft className="h-5 w-5" strokeWidth={2.5} />
              </button>
              <span className="text-lg font-bold tracking-tight text-[#1E2761]">My Cases</span>
            </div>
            <button className="rounded-md bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary">＋ New Case</button>
          </div>
          <div className="flex gap-1 border-b border-[#E5E5EA] px-3 pb-2" role="tablist" aria-label="My Cases queue">
            <button onClick={() => setQueue("assigned")} className={`flex-1 rounded-md px-2 py-1.5 text-xs font-semibold ${queue === "assigned" ? "bg-[#1E2761] text-white" : "text-[#59627A]"}`}>
              Assigned Cases
            </button>
            <button onClick={() => setQueue("next")} className={`flex-1 rounded-md px-2 py-1.5 text-xs font-semibold ${queue === "next" ? "bg-[#1E2761] text-white" : "text-[#59627A]"}`}>
              My Next Actions
            </button>
          </div>
          <div className="flex-1 overflow-auto border-t border-[#E5E5EA] bg-white">
            <div className="flex items-center justify-between border-b border-[#E5E5EA] px-3 py-3">
              <span className="text-xs font-semibold uppercase tracking-wide text-[#59627A]">{queue === "assigned" ? "Assigned Cases" : "Next Actions"} <span className="ml-1 text-[#8A93A5]">4</span></span>
              <Search className="h-4 w-4 text-[#8A93A5]" />
            </div>
            {[
              ["CASE-01084", "Production line controller offline", "NORTHSTAR MFG", "CRITICAL", "1h 24m"],
              ["CASE-01079", "SSO login failures after policy update", "ALPINE HEALTH", "HIGH", "3h 10m"],
              ["CASE-01072", "Export report times out", "MERIDIAN FINANCIAL", "MEDIUM", "6h 42m"],
              ["CASE-01068", "Workstation diagnostics request", "CRESCENT BIO", "LOW", "1d 2h"],
            ].map(([id, title, customer, priority, sla], index) => (
            <button key={id} className={`block w-full px-3 py-3 text-left transition-colors ${index === 0 ? "bg-[#E8EEFF]" : "bg-white hover:bg-[#F2F5FF]"}`}>
              <div className="flex items-start justify-between gap-3">
                <span className="break-words text-xs font-bold tracking-wide text-[#1E2761]">{id}</span>
                <span className="break-words text-right text-sm font-semibold text-foreground">{customer}</span>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-x-4">
                <div className="min-w-0 space-y-2">
                  <div className="min-w-0"><p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground/70">Assigned To</p><p className="mt-0.5 break-words text-sm text-foreground">J. Martinez</p></div>
                  <div className="min-w-0"><p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground/70">Next Action By</p><p className="mt-0.5 break-words text-sm text-foreground">{index === 2 ? "A. Chen" : "J. Martinez"}</p></div>
                </div>
                <div className="min-w-0 space-y-2 border-l border-[#EEF0F4] pl-4">
                  <div className="min-w-0"><p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground/70">Priority</p><span className={`mt-0.5 inline-flex max-w-full rounded-full px-2 py-0.5 text-[11px] font-semibold ${priority === "CRITICAL" ? "bg-destructive text-white" : priority === "HIGH" ? "bg-[#FF9500] text-white" : priority === "MEDIUM" ? "bg-primary text-white" : "bg-[#34C759] text-white"}`}>{priority}</span></div>
                  <div className="min-w-0"><p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground/70">Current Stage</p><span className="mt-0.5 inline-flex max-w-full whitespace-normal rounded-full bg-primary px-2 py-0.5 text-[11px] font-semibold text-white">In Progress</span></div>
                </div>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-x-4 border-t border-[#EEF0F4] pt-2">
                <div className="min-w-0"><p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground/70">Next Action Due</p><p className="mt-0.5 break-words text-sm font-semibold text-[#1E2761]">Today, 2:30 PM</p></div>
                <div className="min-w-0 border-l border-[#EEF0F4] pl-4"><p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground/70">Target</p><p className="mt-0.5 text-sm font-medium text-[#FF9500]">{sla}</p></div>
              </div>
              <span className="sr-only">{title}</span>
            </button>
            ))}
          </div>
        </aside>

        {/* CaseWorkspace composition, using its current compact header and real tab labels */}
        <section className="flex min-w-0 flex-[1.08] flex-col overflow-hidden border-r border-[#E5E5EA] bg-white">
          <div className="case-header-compact shrink-0 overflow-hidden border-b border-[#E5E5EA] px-6 pb-4 pt-5">
            <div className="mb-2 flex items-baseline justify-start gap-3">
              <h1 className="shrink-0 text-[2.25rem] font-bold leading-none text-foreground">CASE-01084</h1>
              <h2 className="min-w-0 truncate text-[1.6875rem] font-semibold leading-snug text-foreground">Production line controller offline</h2>
            </div>
            <div className="mb-2">
              <section className="shrink-0 rounded-xl border border-[#D6E4FF] bg-[#EEF4FF] px-3.5 py-3">
                <div className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm min-[760px]:grid-cols-3">
                  <div className="min-w-0"><div className="mb-1 text-xs font-medium uppercase tracking-wider text-muted-foreground">Customer</div><div className="truncate font-medium text-primary">Northstar Manufacturing</div></div>
                  <div className="min-w-0"><div className="mb-1 text-xs font-medium uppercase tracking-wider text-muted-foreground">Contact</div><div className="truncate font-medium text-primary">Elena Vasquez</div></div>
                  <div><div className="mb-1 text-xs font-medium uppercase tracking-wider text-muted-foreground">Phone</div><div className="text-sm font-medium text-primary">(312) 555-0184</div></div>
                  <div className="min-w-0"><div className="mb-1 text-xs font-medium uppercase tracking-wider text-muted-foreground">Email</div><div className="truncate text-sm font-medium text-primary">e.vasquez@northstarmfg.com</div></div>
                  <div><div className="mb-1 text-xs font-medium uppercase tracking-wider text-muted-foreground">Asset</div><div className="truncate font-medium text-primary">Line Controller NC-440</div></div>
                  <div><div className="mb-1 text-xs font-medium uppercase tracking-wider text-muted-foreground">Serial #</div><div className="text-sm font-medium">NS-440-92817</div></div>
                </div>
              </section>
            </div>
            <div className="mb-3 w-full max-w-full">
              <div className="flex w-full max-w-full flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-[#D6E4FF] bg-[#EEF4FF] px-3 py-2">
                <div className="flex items-center gap-1"><span className="text-sm font-bold">Priority</span><span className="rounded-full border border-slate-500 bg-red-50 px-2.5 py-1.5 text-sm font-bold text-red-700">CRITICAL</span></div>
                <div className="flex items-center gap-1"><span className="text-sm font-bold">Current Stage</span><span className="rounded-full border border-slate-500 bg-indigo-50 px-2.5 py-1.5 text-sm font-bold text-indigo-700">In Progress</span></div>
                <div className="flex items-center gap-1"><span className="text-sm font-bold">Category</span><span className="rounded-full border border-gray-400 bg-cyan-50 px-2.5 py-1.5 text-sm font-bold text-cyan-700">Network / Infrastructure</span></div>
                <div className="flex items-center gap-1"><span className="text-sm font-bold">Assigned To</span><span className="inline-flex items-center gap-1 rounded-full border border-gray-300 bg-gray-50 px-2.5 py-1.5 text-sm font-bold"><UserRound className="h-3.5 w-3.5 text-primary" /> J. Martinez</span></div>
                <div className="flex min-w-0 flex-1 basis-[420px] flex-wrap items-center gap-x-3 gap-y-2">
                  <div className="flex items-center gap-2 rounded-xl border border-[#D6E4FF] bg-[#EEF4FF]">
                    <CalendarClock className="ml-2 h-4 w-4 text-muted-foreground" />
                    <span className="text-sm font-bold">Next Action By</span>
                    <span className="rounded-full border border-gray-300 bg-gray-50 px-2 py-1 text-xs font-bold text-primary">J. Martinez</span>
                    <span className="text-xs font-bold">Next Action Due</span>
                    <span className="mr-2 text-xs font-medium text-[#FF9500]">Today, 2:30 PM</span>
                  </div>
                  <div className="flex items-center gap-1.5 text-[10px] font-semibold text-[#1A7F37]"><Clock3 className="h-3.5 w-3.5" /> 1st Response <span className="text-[#FF9500]">1h 24m</span></div>
                </div>
              </div>
            </div>
            <div className="w-full min-w-0">
              <div className="flex w-full items-start">
                {steps.map((step, i) => (
                  <div key={step} className="flex min-w-0 flex-1 flex-col items-center px-0.5">
                    <span className={`flex h-6 w-full items-end justify-center px-0.5 pb-1 text-center text-[9px] font-semibold leading-[1.05] ${i < 1 ? "text-[#1E2761]" : i === 1 ? "text-[#1E2761]" : "text-[#9CA3AF]"}`}>{step}</span>
                    <div className={`flex h-4 w-4 items-center justify-center rounded-full border-2 ${i === 0 ? "border-[#1E2761] bg-[#1E2761]" : i === 1 ? "border-[#1E2761] bg-white ring-2 ring-[#1E2761]/20" : "border-[#D1D5DB] bg-white"}`}>
                      {i === 0 && <Check className="h-2.5 w-2.5 text-white" />}{i === 1 && <div className="h-2 w-2 rounded-full bg-[#1E2761]" />}
                    </div>
                    {i < 2 && <span className="mt-1 text-[8px] font-medium text-muted-foreground">{i === 0 ? "Jun 12 · 9:14 AM" : "Jun 12 · 10:02 AM"}</span>}
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="shrink-0 border-b border-[#E5E5EA] px-6 pt-1">
            <div className="flex h-auto w-full items-end justify-start gap-1 border-b border-[#B8C7E6] bg-transparent p-0">
              {tabs.map(({ id, label, Icon, color }) => (
                <button key={id} onClick={() => setActiveTab(id)} title={label} data-state={activeTab === id ? "active" : "inactive"} className={`group relative flex min-w-0 flex-1 items-center justify-center gap-2 rounded-t-md border border-b-0 px-2 py-2.5 text-base font-semibold leading-tight text-muted-foreground transition-colors hover:border-[#D0D5E2] hover:bg-white/70 hover:text-foreground data-[state=active]:z-10 data-[state=active]:-mb-px data-[state=active]:border-[#B8C7E6] data-[state=active]:bg-white data-[state=active]:text-primary data-[state=active]:shadow-[0_-2px_5px_rgba(30,39,97,0.08)] ${activeTab === id ? "z-10 -mb-px border-[#B8C7E6] bg-white text-primary shadow-[0_-2px_5px_rgba(30,39,97,0.08)]" : "border-transparent"}`}>
                  <Icon className="h-5 w-5 shrink-0 group-data-[state=active]:text-primary" style={{ color }} /><span className="truncate">{label}</span>
                </button>
              ))}
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {activeTab === "summary" ? (
              <div className="space-y-4 p-4 sm:p-5">
                <div className="grid grid-cols-1 items-stretch gap-4 min-[700px]:grid-cols-2 min-[1050px]:grid-cols-3">
                  <div className="rounded-lg border border-[#B8C7E6] bg-[#F1F5FF] p-3">
                    <div className="mb-1.5 flex items-center gap-2 text-sm font-semibold text-primary"><Sparkles className="h-4 w-4" />Case Summary (Drafted by AI)</div>
                    <p className="text-sm leading-relaxed text-foreground/80">The production line controller has gone offline following a firmware update. The unit displays error code E-402 and operators are unable to restart the line. Remote diagnostics indicate a communication fault between the controller and the plant network.</p>
                  </div>
                  <div className="rounded-lg border border-[#B8C7E6] bg-[#F1F5FF] p-3">
                    <div className="mb-1.5 flex items-center gap-2 text-sm font-semibold text-primary"><FileText className="h-4 w-4" />Latest Updates</div>
                    <p className="text-sm leading-relaxed text-foreground/80">Customer confirmed the controller dropped off the network at 9:14 AM. Engineering is reviewing the diagnostic bundle and checking the switch-port configuration for a matching E-402 fault signature.</p>
                  </div>
                  <div className="rounded-lg border border-[#B8C7E6] bg-[#F1F5FF] p-3">
                    <div className="mb-1.5 flex items-center gap-2 text-sm font-semibold text-primary"><Sparkles className="h-4 w-4" />Resolution Summary (Drafted by AI)</div>
                    <p className="text-sm leading-relaxed text-muted-foreground">No resolution draft yet.</p>
                  </div>
                </div>
              </div>
            ) : (
              <div className="p-5 text-sm text-muted-foreground">{tabs.find(tab => tab.id === activeTab)?.label} tab — shown in the source workspace; live tab content is not connected in this isolated baseline.</div>
            )}
          </div>
        </section>

        {/* ContextPanel current default Teams mode: faithful shell and illustrative static thread */}
        <aside className="relative flex min-w-[320px] flex-[0.92] flex-col border-l border-[#E5E5EA] bg-[#F8F9FA]">
          <div className="flex shrink-0 items-center justify-between border-b border-[#E5E5EA] px-4 pb-0 pt-2">
            <div className="flex h-10 items-center gap-1.5">
              <MessageSquare className="h-3.5 w-3.5 text-muted-foreground" />
              <span className="text-lg font-bold tracking-tight text-[#1E2761]">Teams</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="rounded-full bg-[#E9F7EF] px-2 py-1 text-[10px] font-semibold text-[#1A7F37]">Connected</span>
              <button className="flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground"><ChevronRight className="h-5 w-5" strokeWidth={2.5} /></button>
            </div>
          </div>
          <div className="flex-1 overflow-auto px-4 py-4">
            <div className="mb-4 flex items-center justify-between">
              <div><div className="text-sm font-semibold text-[#26334C]">Case conversation</div><div className="mt-0.5 text-xs text-muted-foreground">CASE-01084 · Production line controller offline</div></div>
              <button className="rounded-md border border-[#D5DCE8] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#1E2761]">＋ New chat</button>
            </div>
            <div className="mb-3 flex justify-center"><span className="rounded-full bg-[#E9EDF4] px-2.5 py-1 text-[10px] font-medium text-[#697386]">Today</span></div>
            <div className="mb-4 flex gap-2.5">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#5856D6] text-[10px] font-bold text-white">TW</div>
              <div className="min-w-0">
                <div className="mb-1 flex items-center gap-1.5"><span className="text-xs font-semibold text-[#26334C]">T. Williams</span><span className="rounded bg-[#5856D6] px-1.5 py-0.5 text-[9px] font-semibold text-white">Engineering</span><span className="text-[10px] text-muted-foreground">10:18 AM</span></div>
                <div className="rounded-r-lg rounded-bl-lg border border-[#E3E6EC] bg-white p-3 text-sm leading-relaxed text-[#344054]">I reviewed the diagnostic bundle. The E-402 fault matches a controller handshake timeout after the firmware update. Checking the switch-port logs now to confirm the network path.</div>
              </div>
            </div>
            <div className="mb-4 flex flex-row-reverse gap-2.5">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary text-[10px] font-bold text-white">JM</div>
              <div className="min-w-0">
                <div className="mb-1 flex items-center justify-end gap-1.5"><span className="text-[10px] text-muted-foreground">10:24 AM</span><span className="text-xs font-semibold text-[#26334C]">J. Martinez</span></div>
                <div className="rounded-l-lg rounded-br-lg bg-[#E7F0FF] p-3 text-sm leading-relaxed text-[#344054]">Thanks, I’ll keep Elena updated and confirm whether the line can be safely restarted once we have the port diagnostics.</div>
              </div>
            </div>
            <div className="mt-6 rounded-lg border border-dashed border-[#CBD3E1] bg-white/70 p-3 text-center text-xs text-muted-foreground">
              Teams messages are illustrative in this isolated mockup.
            </div>
          </div>
          <div className="border-t border-[#E5E5EA] bg-white p-3">
            <div className="flex items-center gap-2 rounded-lg border border-[#D5DCE8] bg-[#F8F9FA] px-3 py-2.5 text-sm text-muted-foreground">
              <span className="flex-1">Type a message</span><Paperclip className="h-4 w-4" /><ArrowDown className="h-4 w-4 rotate-[-90deg]" />
            </div>
            <div className="mt-2 flex items-center justify-between px-1 text-[10px] text-muted-foreground"><span>Internal — CASE-01084</span><span>Enter to send</span></div>
          </div>
        </aside>
      </main>
    </div>
  );
}