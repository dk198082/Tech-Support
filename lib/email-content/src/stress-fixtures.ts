/** Synthetic Outlook-style correspondence; no customer data. Shared by UI regressions. */
export function longOutlookThread(replies = 100): string {
  return Array.from({ length: replies }, (_, i) => `
    <div id="divRplyFwdMsg"><b>From:</b> Sender ${i}<br>Sent: Monday<br>Subject: Support ${i}</div>
    <p style="font-family:Calibri;font-size:11pt">Reply ${i}: ${"Diagnostic details and next steps. ".repeat(30)}</p>
    <table><tr><th>Check</th><td>Passed ${i}</td></tr></table>
    <ul><li>First action</li><li>Second action</li></ul>
    <a href="https://example.test/help">Guide</a><img src="https://tracker.test/pixel">
  `).join("") + "<p>Oldest supported history ends here.</p>";
}

export function nestedUnsupportedWrappers(depth: number): string {
  return "<div>" + "<unknown-wrapper>".repeat(depth)
    + '<a href="javascript:evil()"><b onclick="evil()">Keep history</b><img src="https://tracker.test/pixel"><script>evil()</script></a>'
    + "</unknown-wrapper>".repeat(depth) + "</div>";
}
