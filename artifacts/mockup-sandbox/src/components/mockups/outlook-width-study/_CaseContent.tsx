import { useState, type ReactNode } from "react";
import {
  Activity, ArrowDownLeft, ArrowUpRight, BookOpen, CalendarClock,
  Check, ChevronDown, Clock3, ExternalLink, FileText, Mail, MessageSquare,
  Paperclip, Phone, Search, Sparkles, UserRound, Wrench, X,
} from "lucide-react";

type CaseContentProps = { layout: "third" | "twoThirds" };
type CaseTab = "overview" | "activity" | "attachments";
type ActionKind = "email" | "teams" | "kb" | "resolve" | "customer" | null;

const updates = [
  { time: "Today · 10:14 AM", author: "Maya Chen", text: "Requested the drive-status indicator and a short video of the fault at startup." },
  { time: "Yesterday · 3:42 PM", author: "Maya Chen", text: "Reviewed prior service notes. Similar intermittent homing issue was traced to a loose encoder connector." },
  { time: "Jun 16 · 11:08 AM", author: "Evelyn Hart", text: "Case opened: MP999 stops before completing the homing sequence." },
];

const attachments = [
  { name: "MP999_startup_error.jpg", detail: "Image · 2.4 MB · Jun 17, 2025" },
  { name: "MP999_service_history.pdf", detail: "PDF · 684 KB · Jun 16, 2025" },
];

function Field({ label, children, className = "" }: { label: string; children: ReactNode; className?: string }) {
  return <div className={`td-case-field ${className}`}><span className="td-case-label">{label}</span><div className="td-case-value">{children}</div></div>;
}

function SectionHeading({ children }: { children: ReactNode }) {
  return <div className="td-case-section-heading"><h3>{children}</h3></div>;
}

export function CaseContent({ layout }: CaseContentProps) {
  const [tab, setTab] = useState<CaseTab>("overview");
  const [stage, setStage] = useState("In Progress");
  const [priority, setPriority] = useState("High");
  const [category, setCategory] = useState("Hardware");
  const [owner, setOwner] = useState("Maya Chen");
  const [nextAction, setNextAction] = useState("2025-06-19T14:00");
  const [action, setAction] = useState<ActionKind>(null);
  const [notice, setNotice] = useState("");
  const [query, setQuery] = useState("");

  const openAction = (kind: Exclude<ActionKind, null>) => {
    setAction(kind);
    setNotice("");
  };

  return (
    <main className={`td-case-content td-case-${layout}`}>
      <div className="td-case-titlebar">
        <div className="td-case-title-copy">
          <div className="td-case-breadcrumb"><span>Cases</span><span>/</span><span>Open cases</span><span>/</span><strong>CASE-01088</strong></div>
          <div className="td-case-title-row"><span className="td-case-id">CASE-01088</span><h1>MP999 stops during homing sequence</h1></div>
          <p className="td-case-subtitle">Customer support case <span>•</span> Opened Jun 16, 2025 at 11:08 AM</p>
        </div>
        <div className="td-case-actions" aria-label="Case actions">
          <button onClick={() => openAction("email")}><Mail />Email</button>
          <button onClick={() => openAction("teams")}><MessageSquare />Teams</button>
          <button onClick={() => openAction("kb")}><BookOpen />KB</button>
          <button className="td-case-resolve" onClick={() => openAction("resolve")}><Check />Resolve</button>
        </div>
      </div>

      <section className="td-case-record" aria-label="Case details">
        <div className="td-case-record-grid">
          <Field label="Customer"><button className="td-case-link" onClick={() => openAction("customer")}>North Coast Materials Lab <ExternalLink /></button></Field>
          <Field label="Contact"><span>Evelyn Hart</span></Field>
          <Field label="Phone"><a href="tel:+14155550184"><Phone />+1 (415) 555-0184</a></Field>
          <Field label="Email"><a href="mailto:e.hart@northcoastlab.example">e.hart@northcoastlab.example</a></Field>
          <Field label="Asset"><span><Wrench />MP999 Universal Testing Machine</span></Field>
          <Field label="Serial #"><strong>186476-2</strong></Field>
        </div>
      </section>

      <section className="td-case-controls" aria-label="Case workflow controls">
        <Field label="Stage"><select aria-label="Stage" value={stage} onChange={event => setStage(event.target.value)}><option>New/Unassigned</option><option>In Progress</option><option>Solution Identified</option><option>Pending Resolution</option><option>Closed</option></select></Field>
        <Field label="Priority"><select aria-label="Priority" value={priority} onChange={event => setPriority(event.target.value)}><option>Critical</option><option>High</option><option>Medium</option><option>Low</option></select></Field>
        <Field label="Category"><select aria-label="Category" value={category} onChange={event => setCategory(event.target.value)}><option>Hardware</option><option>Software</option><option>Authentication</option><option>Network / Infrastructure</option><option>Firmware</option><option>Billing</option><option>Training</option><option>Security</option><option>Other</option></select></Field>
        <Field label="Case Owner"><select aria-label="Case Owner" value={owner} onChange={event => setOwner(event.target.value)}><option>Maya Chen</option><option>Daniel Ruiz</option><option>Priya Nair</option><option>Unassigned</option></select></Field>
        <Field label="Assigned To"><select aria-label="Assigned To" defaultValue="Maya Chen"><option>Maya Chen</option><option>Daniel Ruiz</option><option>Priya Nair</option><option>Unassigned</option></select></Field>
        <Field label="Next Action By"><select aria-label="Next Action By" defaultValue="Customer"><option>Customer</option><option>Agent</option><option>Unassigned</option></select></Field>
        <Field label="Next action person"><button className="td-case-person" onClick={() => setNotice(notice ? "" : "Next action assigned to Evelyn Hart") }><UserRound />Evelyn Hart<ChevronDown /></button></Field>
        <Field label="Next action due"><input aria-label="Next action due" type="datetime-local" value={nextAction} onChange={event => setNextAction(event.target.value)} /></Field>
        <Field label="Target / SLA"><span className="td-case-sla"><Clock3 /> 18h 42m remaining</span></Field>
      </section>

      <section className="td-case-journey" aria-label="Case Journey">
        <div className="td-case-journey-heading"><span>Case Journey</span><small>Created Jun 16, 2025</small></div>
        <div className="td-case-steps">
          {["New", "In Progress", "Solution", "Pending", "Closed"].map((name, index) => (
            <div className={`td-case-step ${index < 1 ? "is-done" : index === 1 ? "is-current" : ""}`} key={name}>
              <span className="td-case-step-bar" /><div><strong>{name}</strong>{index === 0 && <small>Jun 16 · 11:08 AM</small>}{index === 1 && <small>Jun 16 · 1:26 PM</small>}</div>
            </div>
          ))}
        </div>
      </section>

      <nav className="td-case-tabs" aria-label="Case detail tabs">
        <button className={tab === "overview" ? "is-active" : ""} onClick={() => setTab("overview")}><Activity />Overview</button>
        <button className={tab === "activity" ? "is-active" : ""} onClick={() => setTab("activity")}><FileText />Case Log / Activity<span className="td-case-tab-count">6</span></button>
        <button className={tab === "attachments" ? "is-active" : ""} onClick={() => setTab("attachments")}><Paperclip />Attachments<span className="td-case-tab-count">2</span></button>
      </nav>

      {tab === "overview" && <div className="td-case-overview">
        <section className="td-case-description">
          <SectionHeading>Case description <button className="td-case-text-action" onClick={() => setNotice("Description editing is available in the full TechDesk app.")}>Edit description</button></SectionHeading>
          <p>MP999 stops before completing the homing sequence. The display remains on “Moving to home position” and the crosshead does not return to zero. Power cycling restores operation temporarily; the issue has recurred twice this week. Customer reports no recent configuration changes.</p>
        </section>

        <div className="td-case-summary-grid">
          <article className="td-case-card td-case-ai">
            <SectionHeading><span><Sparkles />AI Summary</span><em>AI draft</em></SectionHeading>
            <p>Intermittent homing failure on MP999 (S/N 186476-2). Unit temporarily recovers after restart. Prior service history notes encoder connector sensitivity; verify connector seating and inspect the drive-status indicator before recommending parts.</p>
          </article>
          <article className="td-case-card td-case-recommendation">
            <SectionHeading><span><BookOpen />Recommended Next Step</span></SectionHeading>
            <p>Ask the customer to reseat the encoder connection with power isolated, then run one homing cycle while recording the drive-status indicator.</p>
            <button className="td-case-inline-action" onClick={() => openAction("kb")}>Search knowledge base <ArrowUpRight /></button>
          </article>
          <article className="td-case-card td-case-latest">
            <SectionHeading><span><FileText />Latest Updates</span><button className="td-case-icon-action" aria-label="Edit latest updates" onClick={() => setNotice("Latest update editing is available in the full TechDesk app.")}>Edit</button></SectionHeading>
            <p>Requested the drive-status indicator and a short video of the fault at startup. Waiting for customer evidence before confirming whether this is the encoder connection or drive assembly.</p>
            <small>From email · Today, 10:14 AM</small>
          </article>
          <article className="td-case-card td-case-resolution">
            <SectionHeading><span><Check />Resolution Summary</span><em>Drafted by AI</em></SectionHeading>
            <p>No resolution summary yet.</p>
            <button className="td-case-inline-action" onClick={() => openAction("resolve")}>Open resolution <ArrowUpRight /></button>
          </article>
        </div>

        <section className="td-case-email-chain">
          <SectionHeading>Email chain <button className="td-case-text-action" onClick={() => openAction("email")}>Open email</button></SectionHeading>
          <article className="td-case-message">
            <div className="td-case-message-icon"><ArrowDownLeft /></div>
            <div className="td-case-message-body">
              <div className="td-case-message-top"><strong>Evelyn Hart</strong><time>Today · 10:14 AM</time></div>
              <div className="td-case-message-meta">To: Tinius Olsen Technical Support <span>·</span> Subject: RE: CASE-01088 — MP999 homing issue</div>
              <p>We can reproduce it after the instrument has been idle overnight. I’ll send the drive status and a video of the next startup cycle this afternoon.</p>
              <button className="td-case-text-action" onClick={() => openAction("email")}>Reply</button>
            </div>
          </article>
          <article className="td-case-message">
            <div className="td-case-message-icon outgoing"><ArrowUpRight /></div>
            <div className="td-case-message-body">
              <div className="td-case-message-top"><strong>Maya Chen</strong><time>Yesterday · 3:42 PM</time></div>
              <div className="td-case-message-meta">To: Evelyn Hart <span>·</span> Subject: RE: CASE-01088 — MP999 homing issue</div>
              <p>Could you confirm whether the drive-status indicator changes during the failed homing sequence? Please include a short video if possible.</p>
            </div>
          </article>
        </section>
      </div>}

      {tab === "activity" && <section className="td-case-activity-panel">
        <SectionHeading>Case Log / Activity <button className="td-case-text-action" onClick={() => setNotice("A new activity note can be added in the full TechDesk app.")}>Add note</button></SectionHeading>
        <div className="td-case-timeline">
          {updates.map(item => <article className="td-case-timeline-item" key={item.time}><span className="td-case-timeline-dot" /><time>{item.time}</time><strong>{item.author}</strong><p>{item.text}</p></article>)}
          <article className="td-case-timeline-item"><span className="td-case-timeline-dot" /><time>Jun 16 · 11:08 AM</time><strong>Case created</strong><p>Case created from customer email and assigned to Maya Chen.</p></article>
        </div>
      </section>}

      {tab === "attachments" && <section className="td-case-attachments-panel">
        <SectionHeading>Attachments <button className="td-case-text-action" onClick={() => setNotice("Attach an email from the full TechDesk app.")}>Attach email</button></SectionHeading>
        {attachments.map(file => <article className="td-case-attachment" key={file.name}><span className="td-case-file-icon"><Paperclip /></span><div><strong>{file.name}</strong><small>{file.detail}</small></div><button aria-label={`Preview ${file.name}`} onClick={() => setNotice(`Preview selected: ${file.name}`)}>Preview</button></article>)}
        <div className="td-case-attachment-note">Email attachments and files linked to this case appear here.</div>
      </section>}

      {notice && <div className="td-case-notice" role="status"><span>{notice}</span><button aria-label="Dismiss message" onClick={() => setNotice("")}><X /></button></div>}
      {action && <div className="td-case-modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) setAction(null); }}>
        <section className="td-case-modal" role="dialog" aria-modal="true" aria-labelledby="td-case-modal-title">
          <button className="td-case-modal-close" aria-label="Close" onClick={() => setAction(null)}><X /></button>
          <div className="td-case-modal-kicker">CASE-01088</div>
          <h2 id="td-case-modal-title">{action === "email" ? "Email customer" : action === "teams" ? "Teams conversation" : action === "kb" ? "Knowledge Base" : action === "resolve" ? "Resolve case" : "Customer record"}</h2>
          {action === "email" && <><p>Compose a reply to Evelyn Hart in the case email thread.</p><textarea aria-label="Email message" placeholder="Write your reply…" /><button className="td-case-modal-primary" onClick={() => setNotice("Sample only — no email sent.")}>Send and log</button></>}
          {action === "teams" && <><p>Open the linked conversation for North Coast Materials Lab.</p><div className="td-case-modal-info"><MessageSquare /> No Teams conversation linked to this case yet.</div><button className="td-case-modal-primary" onClick={() => setNotice("Teams actions are disabled in this mockup.")}>Open Teams</button></>}
          {action === "kb" && <><p>Search articles related to the MP999 homing sequence.</p><label className="td-case-search"><Search /><input value={query} onChange={event => setQuery(event.target.value)} placeholder="Search knowledge base" /></label><div className="td-case-result"><strong>MP999: Verify encoder connection</strong><small>Service note · Homing / motion control</small></div><div className="td-case-result"><strong>Drive status indicator reference</strong><small>Technical guide · MP series</small></div></>}
          {action === "resolve" && <><p>Review resolution details before closing this case.</p><label className="td-case-modal-label">Resolution summary<textarea aria-label="Resolution summary" defaultValue="Pending customer confirmation of encoder connection and successful homing cycle." /></label><div className="td-case-modal-info"><CalendarClock /> Status will move to Pending Resolution.</div><button className="td-case-modal-primary" onClick={() => { setStage("Pending Resolution"); setAction(null); setNotice("Sample only — no case changes saved."); }}>Mark pending resolution</button></>}
          {action === "customer" && <><p>Account details for the case contact.</p><div className="td-case-modal-info"><UserRound />North Coast Materials Lab · Evelyn Hart</div><div className="td-case-modal-info"><Phone />+1 (415) 555-0184</div><button className="td-case-modal-primary" onClick={() => setAction(null)}>Return to case</button></>}
        </section>
      </div>}
    </main>
  );
}
