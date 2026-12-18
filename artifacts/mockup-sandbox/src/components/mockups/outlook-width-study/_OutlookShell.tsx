import { useState, type ReactNode } from "react";
import {
  Archive, CalendarDays, ChevronDown, FileText, Flag, Grid2X2, Inbox,
  Mail, Menu, Paperclip, Search, Send, Settings, Trash2, Users,
} from "lucide-react";
import "./_group.css";

type OutlookShellProps = {
  width: "third" | "twoThirds";
  linked: boolean;
  children: ReactNode;
};

export function OutlookShell({ width, linked, children }: OutlookShellProps) {
  const [query, setQuery] = useState("");
  const mailItems = [
    { sender: "Evelyn Hart", time: "10:42 AM", subject: "RE: MP999 homing sequence issue", snippet: "The homing sequence is still stopping on the MP999…", linked: true },
    { sender: "Shannon Camp", time: "9:16 AM", subject: "Service notes for this week", snippet: "The updated checklist is ready for review." },
    { sender: "Field Service", time: "Yesterday", subject: "Workshop schedule · June", snippet: "Please review the revised availability…" },
    { sender: "Brian Bushey", time: "Yesterday", subject: "Calibration certificate review", snippet: "Notes from the last service visit." },
  ].filter((item) => `${item.sender} ${item.subject} ${item.snippet}`.toLowerCase().includes(query.toLowerCase()));

  return (
    <div className={`ow-study ${width === "third" ? "ow-third" : "ow-two-thirds"} ${linked ? "ow-linked" : "ow-unselected"}`}>
      <header className="ow-hostbar">
        <Grid2X2 />
        <span className="ow-app-name">Outlook</span>
        <label className="ow-global-search">
          <Search />
          <input aria-label="Search sample mailbox" placeholder="Search" value={query} onChange={(event) => setQuery(event.target.value)} />
        </label>
        <div className="ow-host-actions">
          <span className="ow-concept">Interactive concept · Sample data</span>
          <Settings />
          <span className="ow-avatar">BB</span>
        </div>
      </header>
      <div className="ow-ribbon">
        <div className="ow-ribbon-tabs"><span>File</span><strong>Home</strong><span>View</span><span>Help</span></div>
        <div className="ow-ribbon-tools">
          <span className="ow-tool ow-tool-primary"><FileText /> New mail <ChevronDown /></span>
          <span className="ow-tool-rule" />
          <span className="ow-tool ow-tool-muted"><Trash2 /> Delete</span>
          <span className="ow-tool ow-tool-muted"><Archive /> Archive</span>
          <span className="ow-tool"><Mail /> Mark unread</span>
          <span className="ow-tool-rule" />
          <span className="ow-tool"><Flag /> Follow up</span>
          <span className="ow-tool" style={{ marginLeft: "auto", color: "#0f6cbd", fontWeight: 600 }}>T&nbsp; TechDesk</span>
        </div>
      </div>
      <div className="ow-main">
        <div className="ow-outlook">
          <nav className="ow-rail" aria-label="Microsoft apps">
            <span className="ow-rail-item active"><Mail /></span>
            <span className="ow-rail-item"><CalendarDays /></span>
            <span className="ow-rail-item"><Users /></span>
            <span className="ow-rail-item"><FileText /></span>
          </nav>
          <aside className="ow-folders">
            <div className="ow-folder" style={{ marginBottom: 12 }}><Menu /><strong>Folders</strong></div>
            <div className="ow-folder-label">Favorites</div>
            <div className="ow-folder selected"><Inbox />Inbox<em>12</em></div>
            <div className="ow-folder"><Send />Sent Items</div>
            <div className="ow-folder"><FileText />Drafts<em>3</em></div>
            <div className="ow-folder"><Archive />Archive</div>
            <div className="ow-folder-label" style={{ marginTop: 22 }}>brian.bushey</div>
            <div className="ow-folder selected"><Inbox />Inbox<em>12</em></div>
            <div className="ow-folder"><Flag />Flagged</div>
            <div className="ow-folder"><Trash2 />Deleted Items</div>
          </aside>
          <section className="ow-mail-list" aria-label="Inbox sample messages">
            <div className="ow-list-tabs"><strong>Focused</strong><span>Other&nbsp;⌄</span></div>
            {mailItems.map((item) => (
              <article key={item.subject} className={`ow-mail-item ${linked && item.linked ? "selected" : ""}`}>
                <time>{item.time}</time>
                <div className="sender">{item.sender}</div>
                <p style={{ fontWeight: item.linked ? 600 : 500 }}>{item.subject}</p>
                <p className="snippet">{item.snippet}</p>
                {item.linked && <p style={{ display: "flex", alignItems: "center", gap: 5, color: "#476c94" }}><Paperclip size={13} /> CASE-01088</p>}
              </article>
            ))}
            {mailItems.length === 0 && <div className="ow-mail-item">No sample messages match.</div>}
          </section>
          <main className="ow-reading">
            {linked ? (
              <>
                <div style={{ color: "#718094", fontSize: 11 }}>Inbox / North Coast Materials Lab</div>
                <h1 style={{ margin: "12px 0 18px", color: "#263c52", fontSize: 21, fontWeight: 600 }}>RE: MP999 homing sequence issue</h1>
                <div style={{ display: "flex", gap: 11, alignItems: "center", paddingBottom: 14, borderBottom: "1px solid #e3e8ee" }}>
                  <span className="ow-avatar" style={{ width: 38, height: 38, background: "#dcecf1" }}>EH</span>
                  <div><strong style={{ fontSize: 12 }}>Evelyn Hart</strong><div style={{ color: "#718094", fontSize: 11 }}>evelyn.hart@northcoast.example</div><div style={{ color: "#718094", fontSize: 10 }}>To: Brian Bushey</div></div>
                </div>
                <div style={{ maxWidth: 650, padding: "15px 1px", color: "#394e62", fontSize: 13, lineHeight: 1.65 }}>
                  <p>Hi Brian,</p>
                  <p>The homing sequence on our MP999 is still stopping before the test position is reached.</p>
                  <p>The machine is serial number <strong>186476-2</strong>. We have attached the latest service notes for your review.</p>
                  <p>Please let us know what checks you would like us to complete next.</p>
                  <p>Thanks,<br /><strong>Evelyn Hart</strong><br /><span style={{ color: "#718094" }}>North Coast Materials Lab</span></p>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 18, padding: 10, border: "1px solid #d8e1e9", borderRadius: 4, fontSize: 11 }}>
                    <FileText size={17} /> MP999-service-notes.pdf <span style={{ color: "#758398" }}>· 24 KB</span>
                  </div>
                </div>
              </>
            ) : (
              <div className="ow-reading-empty">
                <Mail />
                <strong>Select an item to read</strong>
                <p>Choose a message from your inbox. TechDesk Home remains available alongside your mailbox.</p>
              </div>
            )}
          </main>
        </div>
        <aside className="ow-techdesk" aria-label="TechDesk Outlook side panel">
          <header className="ow-panel-head">
            <span className="ow-mark">T</span>
            <strong>TechDesk</strong>
            <small>{linked ? "Case context beside your email" : "Technical support workspace"}</small>
            <span className="ow-panel-state"><i />{linked ? "Email linked" : "Home"}</span>
          </header>
          <div className="ow-panel-content">{children}</div>
          <footer className="ow-disclosure">Concept only · Sample data · No mailbox connection or case changes are saved</footer>
        </aside>
      </div>
    </div>
  );
}
