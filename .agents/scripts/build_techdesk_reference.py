from __future__ import annotations

import html
import re
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
INPUTS = [
    ROOT / ".agents/outputs/postgres-model-audit.md",
    ROOT / ".agents/outputs/api-surface-audit.md",
    ROOT / ".agents/outputs/microsoft-formatting-audit.md",
]
OUTPUT = ROOT / ".agents/outputs/techdesk-technical-reference.html"


def inline_markup(value: str) -> str:
    value = html.escape(value.strip())
    value = re.sub(r"`([^`]+)`", r"<code>\1</code>", value)
    value = re.sub(r"\*\*([^*]+)\*\*", r"<strong>\1</strong>", value)
    return value


def table_cells(line: str) -> list[str]:
    return [part.strip() for part in line.strip().strip("|").split("|")]


def markdown_to_html(markdown: str) -> str:
    lines = markdown.splitlines()
    output: list[str] = []
    i = 0
    while i < len(lines):
        line = lines[i].rstrip()
        if not line:
            i += 1
            continue

        heading = re.match(r"^(#{1,4})\s+(.+)$", line)
        if heading:
            level = len(heading.group(1))
            output.append(f"<h{level}>{inline_markup(heading.group(2))}</h{level}>")
            i += 1
            continue

        if (
            "|" in line
            and i + 1 < len(lines)
            and re.match(r"^\s*\|?[\s:|-]+\|", lines[i + 1])
        ):
            headers = table_cells(line)
            i += 2
            rows: list[list[str]] = []
            while i < len(lines) and "|" in lines[i] and lines[i].strip():
                rows.append(table_cells(lines[i]))
                i += 1
            output.append("<div class='table-wrap'><table><thead><tr>")
            output.extend(f"<th>{inline_markup(cell)}</th>" for cell in headers)
            output.append("</tr></thead><tbody>")
            for row in rows:
                output.append("<tr>")
                output.extend(f"<td>{inline_markup(cell)}</td>" for cell in row)
                output.append("</tr>")
            output.append("</tbody></table></div>")
            continue

        if re.match(r"^\s*[-*]\s+", line):
            output.append("<ul>")
            while i < len(lines) and re.match(r"^\s*[-*]\s+", lines[i]):
                item = re.sub(r"^\s*[-*]\s+", "", lines[i])
                output.append(f"<li>{inline_markup(item)}</li>")
                i += 1
            output.append("</ul>")
            continue

        paragraph = [line]
        i += 1
        while (
            i < len(lines)
            and lines[i].strip()
            and not re.match(r"^(#{1,4})\s+", lines[i])
            and not re.match(r"^\s*[-*]\s+", lines[i])
            and not (
                "|" in lines[i]
                and i + 1 < len(lines)
                and re.match(r"^\s*\|?[\s:|-]+\|", lines[i + 1])
            )
        ):
            paragraph.append(lines[i].strip())
            i += 1
        output.append(f"<p>{inline_markup(' '.join(paragraph))}</p>")

    return "\n".join(output)


reports = [path.read_text(encoding="utf-8") for path in INPUTS]
reports[0] = reports[0].replace(
    "# PostgreSQL relation audit (read-only)", "# 1. PostgreSQL Data Model", 1
)
reports[1] = reports[1].replace(
    "# Express API audit (current)", "# 2. Application API Reference", 1
)
reports[2] = reports[2].replace(
    "# Microsoft integrations and presentation audit",
    "# 3. Microsoft Applications and Integrations",
    1,
).replace(
    "# Formatting and presentation conventions",
    "# 4. Formatting and Presentation Conventions",
    1,
)

body = "\n".join(markdown_to_html(report) for report in reports)

document = f"""<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>TechDesk Technical Reference</title>
  <style>
    @page {{ size: A4; margin: 17mm 14mm 17mm; }}
    :root {{
      --ink: #17213f;
      --navy: #1e2761;
      --blue: #3167c6;
      --pale: #eef4ff;
      --line: #c9d6ee;
      --muted: #526079;
      --green: #1d7656;
    }}
    * {{ box-sizing: border-box; }}
    html {{ font-family: Inter, "Segoe UI", Arial, sans-serif; color: var(--ink); }}
    body {{ margin: 0; font-size: 9.2pt; line-height: 1.42; }}
    .cover {{
      min-height: 255mm;
      display: flex;
      flex-direction: column;
      justify-content: center;
      page-break-after: always;
      background: linear-gradient(145deg, #f8faff 0%, #e8f0ff 70%, #dfeaff 100%);
      margin: -17mm -14mm;
      padding: 30mm 25mm;
    }}
    .eyebrow {{
      color: var(--blue);
      font-weight: 750;
      letter-spacing: .13em;
      text-transform: uppercase;
      font-size: 10pt;
    }}
    .cover h1 {{
      font-size: 35pt;
      line-height: 1.05;
      color: var(--navy);
      margin: 8mm 0 5mm;
      max-width: 150mm;
      page-break-before: auto;
      border-bottom: 0;
      padding: 0;
    }}
    .subtitle {{ color: var(--muted); font-size: 15pt; max-width: 145mm; }}
    .meta {{
      margin-top: 26mm;
      border-left: 3px solid var(--blue);
      padding-left: 5mm;
      color: var(--muted);
    }}
    .scope {{
      page-break-after: always;
      padding-top: 8mm;
    }}
    .scope-grid {{
      display: grid;
      grid-template-columns: repeat(2, 1fr);
      gap: 5mm;
      margin: 7mm 0;
    }}
    .scope-card {{
      border: 1px solid var(--line);
      border-radius: 7px;
      background: var(--pale);
      padding: 5mm;
      min-height: 32mm;
    }}
    .scope-card strong {{ display: block; color: var(--navy); font-size: 11pt; margin-bottom: 2mm; }}
    .note {{
      border-left: 3px solid var(--green);
      background: #edf9f4;
      padding: 4mm 5mm;
      margin: 6mm 0;
    }}
    h1 {{
      color: var(--navy);
      font-size: 22pt;
      line-height: 1.15;
      margin: 0 0 7mm;
      padding-top: 3mm;
      page-break-before: always;
      border-bottom: 2px solid var(--blue);
      padding-bottom: 3mm;
    }}
    h2 {{
      color: var(--navy);
      font-size: 15pt;
      line-height: 1.2;
      margin: 8mm 0 3mm;
      break-after: avoid;
    }}
    h3 {{
      color: #294f94;
      font-size: 11.5pt;
      line-height: 1.25;
      margin: 5mm 0 2mm;
      break-after: avoid;
    }}
    h4 {{
      color: var(--ink);
      font-size: 10pt;
      margin: 4mm 0 1.5mm;
      break-after: avoid;
    }}
    p {{ margin: 0 0 3mm; orphans: 3; widows: 3; }}
    ul {{ margin: 1.5mm 0 4mm; padding-left: 5mm; }}
    li {{ margin: 1.2mm 0; }}
    code {{
      font-family: "SFMono-Regular", Consolas, monospace;
      font-size: 8pt;
      background: #edf1f8;
      border-radius: 3px;
      padding: .2mm .7mm;
      overflow-wrap: anywhere;
    }}
    .table-wrap {{ margin: 3mm 0 6mm; }}
    table {{
      width: 100%;
      border-collapse: collapse;
      table-layout: fixed;
      font-size: 7.35pt;
      line-height: 1.32;
    }}
    th {{
      color: white;
      background: var(--navy);
      text-align: left;
      padding: 2.2mm;
      vertical-align: top;
    }}
    td {{
      border: 1px solid var(--line);
      padding: 2mm;
      vertical-align: top;
      overflow-wrap: anywhere;
    }}
    tr:nth-child(even) td {{ background: #f7f9fd; }}
    tr {{ break-inside: avoid; }}
    footer {{
      position: fixed;
      bottom: -11mm;
      left: 0;
      right: 0;
      border-top: 1px solid var(--line);
      padding-top: 2mm;
      color: #66738a;
      font-size: 7pt;
      text-align: center;
    }}
  </style>
</head>
<body>
  <footer>TechDesk Technical Reference · Source-derived snapshot · 18 September 2026</footer>
  <section class="cover">
    <div class="eyebrow">Technical architecture reference</div>
    <h1>TechDesk Data Model, API &amp; Microsoft Integration Guide</h1>
    <div class="subtitle">A source-derived inventory of PostgreSQL relations, API endpoints and implementation functions, Microsoft services, and application formatting conventions.</div>
    <div class="meta">
      <strong>Prepared:</strong> 18 September 2026<br>
      <strong>Application:</strong> Tech Support Agent Cockpit / TechDesk<br>
      <strong>Basis:</strong> Current workspace source, schemas, routes, provider implementations, and architecture documentation
    </div>
  </section>

  <section class="scope">
    <h2>Document scope</h2>
    <p>This document records the implemented application surface as found in the current repository. It is intended for developers, support administrators, security reviewers, and integration owners.</p>
    <div class="scope-grid">
      <div class="scope-card"><strong>PostgreSQL</strong>App/shared tables, native Dynamics relations, TechDesk-owned CRM tables, runtime queues, keys, indexes, and logical relationships.</div>
      <div class="scope-card"><strong>Application API</strong>Public and authenticated Express routes, inputs, outputs, status behavior, dependencies, and core backend function groups.</div>
      <div class="scope-card"><strong>Microsoft platform</strong>Entra ID, Microsoft Graph, Outlook/Exchange Online, Teams, SharePoint, Dynamics 365, token models, permissions, and data flows.</div>
      <div class="scope-card"><strong>Formatting</strong>Identifiers, timestamps, states, priorities, SLA targets, email sanitization, attachment safety, responsive presentation, and theme conventions.</div>
    </div>
    <div class="note"><strong>Views:</strong> The audit found no PostgreSQL views or materialized views referenced by application runtime code. All active relations listed below are tables. Native Dynamics tables queried with <code>SELECT *</code> are documented using the fields the application actually consumes.</div>
    <h2>Reading notes</h2>
    <ul>
      <li><strong>Explicit</strong> facts are directly supported by current source.</li>
      <li><strong>Inferred</strong> facts are marked where behavior is architectural or distributed rather than proven by one implementation point.</li>
      <li>Source references are workspace-relative and identify the implementation evidence used during the audit.</li>
      <li>Secrets, credentials, connection strings, and live customer data are intentionally excluded.</li>
    </ul>
  </section>

  {body}
</body>
</html>
"""

OUTPUT.parent.mkdir(parents=True, exist_ok=True)
OUTPUT.write_text(document, encoding="utf-8")
print(OUTPUT)