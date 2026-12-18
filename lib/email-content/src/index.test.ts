// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { isEmailHtml, sanitizeEmailHtml } from "./index";

function parse(value: string): HTMLElement {
  const body = document.createElement("div");
  body.innerHTML = sanitizeEmailHtml(value);
  return body;
}

afterEach(() => vi.unstubAllGlobals());

describe("shared email safety policy", () => {
  it.each([null, undefined, ""])("renders an empty body for %s", value => {
    expect(sanitizeEmailHtml(value)).toBe("");
  });

  it("removes active elements and their contents, remote resources and source attributes", () => {
    const body = parse(`<div id="host" class="injected" onclick="evil()" data-secret="x">
      Keep this
      <script>evilScript()</script><style>evilStyle</style>
      <iframe src="https://tracker.test" srcdoc="<script>evil()</script>">evilFrame</iframe>
      <form action="https://tracker.test">evilForm<input autofocus onfocus="evil()"></form>
      <object data="https://tracker.test">evilObject</object><embed src="https://tracker.test">
      <applet>evilApplet</applet><audio src="https://tracker.test">evilAudio</audio>
      <video poster="https://tracker.test">evilVideo</video>
      <svg><a href="javascript:evil()">evilSvg</a></svg>
      <base href="https://tracker.test"><meta http-equiv="refresh" content="0;url=https://tracker.test">
      <link rel="stylesheet" href="https://tracker.test">
      <picture><source srcset="https://tracker.test"><img src="cid:logo" srcset="https://tracker.test" onerror="evil()"></picture>
    </div>`);
    expect(body.textContent?.trim()).toBe("Keep this");
    expect(body.querySelectorAll("*")).toHaveLength(1);
    expect(body.firstElementChild?.attributes).toHaveLength(0);
    expect(body.innerHTML).not.toMatch(/evil|tracker|cid:/i);
  });

  it.each([
    "javascript:alert(1)", "java&#x73;cript:alert(1)", "java&#10;script:alert(1)",
    "data:text/html,evil", "vbscript:evil()", "//tracker.test", "/relative", "#fragment", "",
  ])("unwraps a rejected link and still sanitizes its descendants: %s", href => {
    const body = parse(`<p><a href="${href}" data-safe-href="https://forged.test"><span onclick="evil()">Readable</span><img src="https://tracker.test"><script>evil()</script></a></p>`);
    expect(body.innerHTML).toBe("<p><span>Readable</span></p>");
  });

  it("sanitizes descendants of anchors without hrefs and unsupported wrapper tags", () => {
    expect(sanitizeEmailHtml('<div><a><font color="red"><b onmouseover="evil()">Text</b><img src="https://tracker.test"></font></a></div>'))
      .toBe("<div><b>Text</b></div>");
  });

  it.each(["https://example.test/help?q=1&v=2", "http://example.test", "mailto:help@example.test"])(
    "preserves an allowed link with fixed new-tab protections: %s",
    href => {
      const body = parse(`<a href="${href}" target="_self" rel="opener" ping="https://tracker.test" download="file" onclick="evil()">Guide</a>`);
      const anchor = body.querySelector("a")!;
      expect(anchor.getAttribute("href")).toBe(href);
      expect(anchor.getAttribute("target")).toBe("_blank");
      expect(anchor.getAttribute("rel")).toBe("noopener noreferrer");
      expect(anchor.attributes).toHaveLength(3);
    },
  );

  it("allows only bounded typography and spacing, never remote or positioning CSS", () => {
    const body = parse(`<p style="font-family:Calibri;font-weight:bold;font-style:italic;text-align:center;text-decoration:underline;white-space:pre-wrap;color:#123456;background-color:white;font-size:12pt;line-height:1.5;margin:4px;padding:2pt;position:fixed;background-image:url(https://tracker.test);width:100vw">Readable</p>
      <p style="font-size:100px;line-height:10;margin:-1px;padding:99px">Bounded</p>`);
    const style = body.querySelector("p")!.getAttribute("style")!;
    expect(style).toBe("font-family:Calibri;font-weight:bold;font-style:italic;text-align:center;text-decoration:underline;white-space:pre-wrap;color:rgb(18, 52, 86);background-color:white;font-size:12pt;line-height:1.5;margin:4px;margin-top:4px;margin-bottom:4px;margin-left:4px;margin-right:4px;padding:2pt;padding-top:2pt;padding-bottom:2pt;padding-left:2pt;padding-right:2pt");
    expect(body.querySelectorAll("p")[1].hasAttribute("style")).toBe(false);
    expect(body.innerHTML).not.toMatch(/tracker|position|url\(|width:/);
  });

  it("keeps tables, lists, preformatted text and valid cell spans", () => {
    expect(sanitizeEmailHtml('<p>Intro <strong>bold</strong></p><table><tr><th colspan="2" rowspan="0">Header</th><td rowspan="3" colspan="100" width="999">Cell</td></tr></table><ol><li>First</li></ol><pre>line 1\n  line 2</pre>'))
      .toBe('<p>Intro <strong>bold</strong></p><table><tbody><tr><th colspan="2">Header</th><td rowspan="3">Cell</td></tr></tbody></table><ol><li>First</li></ol><pre>line 1\n  line 2</pre>');
  });

  it("preserves Outlook, Gmail, Thunderbird and generic quote boundaries with fixed classes only", () => {
    const body = parse(`<p>Latest</p>
      <div id="x_divRplyFwdMsg" class="injected">From: Sender<br>Sent: Monday<br>Subject: Support</div>
      <div class="gmail_quote injected"><div class="gmail_attr">On Monday, Sender wrote:</div><blockquote cite="https://tracker.test">Earlier</blockquote></div>
      <p class="moz-cite-prefix">On Sunday, Sender wrote:</p>
      <p>From: Sender</p><p>Date: Saturday</p><p>To: Support</p><p>Subject: Request</p><p>Oldest</p>`);
    expect(body.querySelectorAll(".email-quote-header")).toHaveLength(4);
    expect(body.querySelectorAll(".email-quoted-message")).toHaveLength(2);
    expect(body.textContent).toContain("Oldest");
    expect(body.innerHTML).not.toMatch(/injected|id=|cite=|tracker/);
  });

  it("handles malformed nested HTML without admitting active content on reparsing", () => {
    const body = parse('<div><table><tr><td><a href="javascript:evil()"><b onclick="evil()">Keep<img src=x onerror="evil()"><svg><script>evil()</script></svg></table><iframe src=x>');
    expect(body.textContent).toBe("Keep");
    expect(body.querySelector("script, svg, img, iframe, a, [onclick], [onerror]")).toBeNull();
  });
});

describe("shared plain-text email formatting", () => {
  it("does not mistake address headers for HTML and escapes every markup delimiter", () => {
    const value = 'From: Sender <sender@example.test>\r\n\rFirst & second "quote" \'single\'';
    expect(isEmailHtml(value)).toBe(false);
    expect(sanitizeEmailHtml(value))
      .toBe('From: Sender &lt;sender@example.test&gt;<br /><br />First &amp; second &quot;quote&quot; &#039;single&#039;');
  });

  it("linkifies HTTP(S) and mailto while leaving trailing punctuation outside the link", () => {
    const body = parse("See https://example.test/help),.\nEmail mailto:help@example.test!\r\nhttp://example.test/path?");
    expect(Array.from(body.querySelectorAll("a"), a => [a.getAttribute("href"), a.textContent]))
      .toEqual([
        ["https://example.test/help", "https://example.test/help"],
        ["mailto:help@example.test", "mailto:help@example.test"],
        ["http://example.test/path", "http://example.test/path"],
      ]);
    expect(body.innerHTML).toContain("</a>),.<br>");
    expect(body.querySelectorAll("br")).toHaveLength(2);
    for (const anchor of body.querySelectorAll("a")) {
      expect(anchor.target).toBe("_blank");
      expect(anchor.rel).toBe("noopener noreferrer");
    }
  });

  it("never turns quotes or encoded markup in a text URL into active attributes or elements", () => {
    const body = parse('https://example.test/"onmouseover="evil() &lt;img src=x onerror=evil()&gt;');
    expect(body.querySelector("[onmouseover], [onerror], img")).toBeNull();
    // Preserve the formatter's existing trailing-punctuation trimming.
    expect(body.querySelector("a")?.getAttribute("href")).toBe('https://example.test/"onmouseover="evil(');
    expect(body.textContent).toContain("&lt;img");
  });

  it("retains blank lines and marks native quoted and forwarded text headers", () => {
    expect(sanitizeEmailHtml("Latest\n\n> On Monday, Sender wrote:\nEarlier\n-----Original Message-----\nFrom: Sender <sender@example.test>\nSent: Tuesday\nSubject: Request"))
      .toBe('Latest<br /><br /><div class="email-quote-header">&gt; On Monday, Sender wrote:</div><br />Earlier<br /><div class="email-quote-header">-----Original Message-----</div><br /><div class="email-quote-header">From: Sender &lt;sender@example.test&gt;</div><br />Sent: Tuesday<br />Subject: Request');
  });

  it("fails closed to escaped text when no DOMParser is available", () => {
    vi.stubGlobal("DOMParser", undefined);
    expect(sanitizeEmailHtml('<p onclick="evil()">Hello</p>\n<script>evil()</script>'))
      .toBe('&lt;p onclick=&quot;evil()&quot;&gt;Hello&lt;/p&gt;<br />&lt;script&gt;evil()&lt;/script&gt;');
  });
});
