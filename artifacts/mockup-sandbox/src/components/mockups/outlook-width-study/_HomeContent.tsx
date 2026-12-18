import { useMemo, useState } from "react";
import {
  AlertTriangle, ArrowDown, ArrowUp, ArrowUpDown, Briefcase, List, Plus,
  RotateCcw, Users, X,
} from "lucide-react";

type Section = "owned" | "assigned" | "unassigned" | "target" | "all";
type CaseRow = {
  id: string; customer: string; contact: string; stage: string; priority: string;
  category: string; owner: string; nextActionPerson: string; nextActionDue: string;
  targetMinutes: number;
};

const sampleCases: CaseRow[] = [
  { id: "Case-1069", customer: "Northbridge Materials", contact: "Alex Morgan", stage: "In Progress", priority: "HIGH", category: "Load measurement", owner: "Brian Bushey", nextActionPerson: "Brian Bushey", nextActionDue: "Jun 18, 2026 · 2:30 PM", targetMinutes: 74 },
  { id: "Case-1064", customer: "Westmoor Testing", contact: "Hannah Price", stage: "Solution Identified", priority: "CRITICAL", category: "Hydraulic system", owner: "Brian Bushey", nextActionPerson: "Brian Bushey", nextActionDue: "Jun 18, 2026 · 1:45 PM", targetMinutes: 38 },
  { id: "Case-1058", customer: "Alder Scientific", contact: "Dev Patel", stage: "Pending Resolution", priority: "MEDIUM", category: "Software / control", owner: "Brian Bushey", nextActionPerson: "Marta Singh", nextActionDue: "Jun 19, 2026 · 9:00 AM", targetMinutes: 1080 },
  { id: "Case-1047", customer: "Creston Components", contact: "Olivia Reed", stage: "In Progress", priority: "HIGH", category: "Load measurement", owner: "Brian Bushey", nextActionPerson: "Brian Bushey", nextActionDue: "Jun 18, 2026 · 4:15 PM", targetMinutes: 196 },
  { id: "Case-1072", customer: "Meridian Labs", contact: "James Cole", stage: "New/Unassigned", priority: "HIGH", category: "Calibration", owner: "Unassigned", nextActionPerson: "Unassigned", nextActionDue: "Jun 18, 2026 · 3:00 PM", targetMinutes: 94 },
  { id: "Case-1039", customer: "Harland Metals", contact: "Sophie Wu", stage: "In Progress", priority: "MEDIUM", category: "Frame alignment", owner: "Marta Singh", nextActionPerson: "Brian Bushey", nextActionDue: "Jun 19, 2026 · 11:30 AM", targetMinutes: 1330 },
  { id: "Case-1028", customer: "Pinecrest University", contact: "Noah Ellis", stage: "New/Unassigned", priority: "LOW", category: "Software / control", owner: "Unassigned", nextActionPerson: "Unassigned", nextActionDue: "Jun 20, 2026 · 10:00 AM", targetMinutes: 2800 },
  { id: "Case-1016", customer: "Eastfield Polymers", contact: "Mina Garcia", stage: "In Progress", priority: "MEDIUM", category: "Hydraulic system", owner: "Luca Moretti", nextActionPerson: "Brian Bushey", nextActionDue: "Jun 19, 2026 · 2:00 PM", targetMinutes: 1900 },
];

const columns: { key: keyof CaseRow; label: string; width: number; options?: string[] }[] = [
  { key: "id", label: "Case #", width: 104 },
  { key: "customer", label: "Customer", width: 160 },
  { key: "contact", label: "Contact", width: 120 },
  { key: "stage", label: "Stage", width: 142, options: ["New/Unassigned", "In Progress", "Solution Identified", "Pending Resolution"] },
  { key: "priority", label: "Priority", width: 96, options: ["CRITICAL", "HIGH", "MEDIUM", "LOW"] },
  { key: "category", label: "Category", width: 143 },
  { key: "owner", label: "Assigned To", width: 134 },
  { key: "nextActionPerson", label: "Next Action By", width: 139 },
  { key: "nextActionDue", label: "Next Action Due", width: 169 },
  { key: "targetMinutes", label: "Target", width: 98 },
];
const priorityRank: Record<string, number> = { CRITICAL: 4, HIGH: 3, MEDIUM: 2, LOW: 1 };
const defaultFilters: Record<string, string> = Object.fromEntries(columns.map(({ key }) => [key, ""]));

export function HomeContent() {
  const [section, setSection] = useState<Section>("owned");
  const [filters, setFilters] = useState(defaultFilters);
  const [sort, setSort] = useState<{ key: keyof CaseRow; direction: "asc" | "desc" }>({ key: "priority", direction: "desc" });
  const [newCaseOpen, setNewCaseOpen] = useState(false);
  const [selectedCase, setSelectedCase] = useState<string | null>(null);

  const counts = {
    owned: sampleCases.filter((row) => row.owner === "Brian Bushey").length,
    assigned: sampleCases.filter((row) => row.nextActionPerson === "Brian Bushey").length,
    unassigned: sampleCases.filter((row) => row.owner === "Unassigned").length,
    target: sampleCases.filter((row) => row.targetMinutes < 120).length,
    all: sampleCases.length,
  };
  const sectionItems = [
    { id: "owned" as const, title: "Assigned Cases", icon: Briefcase, color: "#1e2761", value: counts.owned },
    { id: "assigned" as const, title: "My Next Actions", icon: Briefcase, color: "#2475b8", value: counts.assigned },
    { id: "unassigned" as const, title: "Unassigned Cases", icon: Users, color: "#c17a19", value: counts.unassigned },
    { id: "target" as const, title: "Target at Risk (< 2h)", icon: AlertTriangle, color: "#bd473c", value: counts.target },
    { id: "all" as const, title: "All Cases", icon: List, color: "#655ba5", value: counts.all },
  ];
  const title = sectionItems.find((item) => item.id === section)?.title ?? "Assigned Cases";
  const selectedRows = sampleCases.filter((row) => {
    if (section === "owned" && row.owner !== "Brian Bushey") return false;
    if (section === "assigned" && row.nextActionPerson !== "Brian Bushey") return false;
    if (section === "unassigned" && row.owner !== "Unassigned") return false;
    if (section === "target" && row.targetMinutes >= 120) return false;
    return Object.entries(filters).every(([key, query]) => {
      if (!query) return true;
      if (key === "targetMinutes") return row.targetMinutes < 120 ? query === "At risk" : query === "On track";
      return String(row[key as keyof CaseRow]).toLowerCase().includes(query.toLowerCase());
    });
  });
  const sortedRows = useMemo(() => [...selectedRows].sort((a, b) => {
    const av = a[sort.key]; const bv = b[sort.key];
    const compare = sort.key === "priority"
      ? (priorityRank[String(av)] ?? 0) - (priorityRank[String(bv)] ?? 0)
      : sort.key === "targetMinutes"
        ? Number(av) - Number(bv)
        : String(av).localeCompare(String(bv));
    return sort.direction === "asc" ? compare : -compare;
  }), [selectedRows, sort]);

  function changeSection(next: Section) {
    setSection(next);
    setFilters(defaultFilters);
  }
  function sortBy(key: keyof CaseRow) {
    setSort((current) => ({ key, direction: current.key === key && current.direction === "asc" ? "desc" : "asc" }));
  }
  function clearFilters() {
    setFilters(defaultFilters);
    setSort({ key: "priority", direction: "desc" });
  }
  const stageClass = (stage: string) => stage === "In Progress" ? "td-stage-progress" : stage === "New/Unassigned" ? "td-stage-new" : stage === "Solution Identified" ? "td-stage-solution" : "td-stage-pending";

  return (
    <>
      <div className="td-home">
        <div className="td-home-top">
          <div>
            <h1>Welcome back, Brian</h1>
            <p>Here’s what needs your attention today.</p>
          </div>
          <button className="td-new-case" onClick={() => setNewCaseOpen(true)}><Plus />New Case</button>
        </div>
        <div className="td-stats" role="tablist" aria-label="Filter home screen">
          {sectionItems.map(({ id, title: label, icon: Icon, color, value }) => (
            <button key={id} className={`td-stat ${section === id ? "active" : ""}`} role="tab" aria-selected={section === id} onClick={() => changeSection(id)}>
              <span className="td-stat-icon" style={{ color, background: `${color}18` }}><Icon /></span>
              <span><span className="td-stat-value">{value}</span><span className="td-stat-label" style={{ display: "block" }}>{label}</span></span>
            </button>
          ))}
        </div>
        <section className="td-table-card">
          <header className="td-table-head">
            <div className="td-table-title"><Briefcase />{title}<span className="td-count">{sortedRows.length}</span></div>
            <button className="td-clear" onClick={clearFilters}><RotateCcw />Clear filters</button>
          </header>
          <div className="td-table-scroll">
            <table className="td-home-table" aria-label={`${title} table`}>
              <colgroup>{columns.map(({ key, width }) => <col key={key} style={{ width }} />)}</colgroup>
              <thead><tr>{columns.map(({ key, label, options }) => {
                const direction = sort.key === key ? sort.direction : null;
                return <th key={key}>
                  <button onClick={() => sortBy(key)}>{label}{direction === "asc" ? <ArrowUp /> : direction === "desc" ? <ArrowDown /> : <ArrowUpDown />}</button>
                  {options ? <select aria-label={`Filter ${label}`} value={filters[key]} onChange={(event) => setFilters((state) => ({ ...state, [key]: event.target.value }))}><option value="">All</option>{options.map((option) => <option key={option}>{option}</option>)}</select>
                    : key === "targetMinutes" ? <select aria-label="Filter Target" value={filters.targetMinutes} onChange={(event) => setFilters((state) => ({ ...state, targetMinutes: event.target.value }))}><option value="">All</option><option>At risk</option><option>On track</option></select>
                      : <input aria-label={`Filter ${label}`} placeholder={key === "id" ? "CASE-…" : "Filter…"} value={filters[key]} onChange={(event) => setFilters((state) => ({ ...state, [key]: event.target.value }))} />}
                </th>;
              })}</tr></thead>
              <tbody>
                {sortedRows.length ? sortedRows.map((row) => (
                  <tr key={row.id} onClick={() => setSelectedCase(row.id)} style={selectedCase === row.id ? { background: "#e8eeff" } : undefined}>
                    <td className="case-id">{row.id}</td><td title={row.customer}>{row.customer}</td><td>{row.contact}</td>
                    <td><span className={`td-pill ${stageClass(row.stage)}`}>{row.stage}</span></td>
                    <td><span className={`td-pill td-priority-${row.priority.toLowerCase()}`}>{row.priority}</span></td>
                    <td title={row.category}>{row.category}</td><td>{row.owner}</td><td>{row.nextActionPerson}</td><td>{row.nextActionDue}</td>
                    <td className={`td-target ${row.targetMinutes < 120 ? "risk" : ""}`}>{row.targetMinutes < 60 ? `${row.targetMinutes}m` : `${Math.floor(row.targetMinutes / 60)}h ${row.targetMinutes % 60}m`}</td>
                  </tr>
                )) : <tr><td colSpan={10} style={{ height: 90, textAlign: "center", color: "#77839a" }}>{Object.values(filters).some(Boolean) ? "No cases match the current filters." : "No open cases in this view."}</td></tr>}
              </tbody>
            </table>
          </div>
        </section>
        <p className="td-home-notice">Sample queue · Select a column heading to sort, or use the filters beneath each heading.</p>
      </div>
      {newCaseOpen && <div className="td-modal-backdrop" onClick={() => setNewCaseOpen(false)}>
        <section className="td-modal" role="dialog" aria-modal="true" aria-labelledby="new-case-title" onClick={(event) => event.stopPropagation()}>
          <h2 id="new-case-title">New case</h2>
          <p>This is a visual concept. Creating or saving a case is disabled.</p>
          <label htmlFor="sample-customer">Customer</label><input id="sample-customer" placeholder="Search customer" />
          <label htmlFor="sample-subject">Case summary</label><input id="sample-subject" placeholder="Describe the issue" />
          <div className="td-modal-actions"><button onClick={() => setNewCaseOpen(false)}><X size={13} style={{ verticalAlign: "middle" }} /> Close</button><button disabled title="No case changes are saved in this mockup" style={{ opacity: .55, cursor: "not-allowed" }}>Create disabled</button></div>
        </section>
      </div>}
    </>
  );
}
