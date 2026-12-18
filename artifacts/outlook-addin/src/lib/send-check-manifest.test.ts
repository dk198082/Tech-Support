// @vitest-environment jsdom
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { expect, it } from "vitest";

it("generates a separate Block pilot manifest while preserving the standard task pane", () => {
  const dir = mkdtempSync(resolve(tmpdir(), "techdesk-send-manifest-"));
  try {
    const script = resolve("scripts/generate-manifest.mjs");
    const ordinary = resolve(dir, "standard.xml");
    const pilot = resolve(dir, "pilot.xml");
    const rollback = resolve(dir, "rollback.xml");
    const env = { ...process.env, GRAPH_CLIENT_ID: "11111111-2222-4333-8444-555555555555" };
    execFileSync(process.execPath, [script, "https://techdesk.example", ordinary], { env });
    execFileSync(process.execPath, [script, "https://techdesk.example", pilot, "--send-checks"], { env });
    execFileSync(process.execPath, [script, "https://techdesk.example", rollback, "--manifest-version=1.0.0.4"], { env });
    const standard = readFileSync(ordinary, "utf8");
    const send = readFileSync(pilot, "utf8");
    expect(standard).not.toContain("OnMessageSend");
    expect(standard).not.toContain("WebApplicationInfo");
    expect(send).toContain('Type="OnMessageSend" FunctionName="techdeskCheckSendSubject" SendMode="Block"');
    expect(send).toContain('<Override type="javascript" resid="SendRuntime.Js"/>');
    expect(send).toContain("api://techdesk.example/11111111-2222-4333-8444-555555555555");
    const parse = (xml: string) => new DOMParser().parseFromString(xml, "application/xml");
    const a = parse(standard), b = parse(send);
    expect(b.getElementsByTagName("parsererror")).toHaveLength(0);
    expect(a.getElementsByTagName("Id")[0].textContent).toBe(b.getElementsByTagName("Id")[0].textContent);
    const surfaces = (doc: Document) => [...doc.getElementsByTagName("ExtensionPoint")]
      .filter(e => /Message(?:Read|Compose)CommandSurface/.test(e.getAttribute("xsi:type") ?? ""))
      .map(e => e.outerHTML);
    expect(surfaces(a)).toHaveLength(4);
    expect(surfaces(b)).toEqual(surfaces(a));
    const taskpanes = (doc: Document) => [...doc.getElementsByTagName("bt:Url")]
      .filter(e => e.getAttribute("id") === "Taskpane.Url").map(e => e.getAttribute("DefaultValue"));
    expect(taskpanes(b)).toEqual(taskpanes(a));
    expect(send).toContain("<SupportsSharedFolders>true</SupportsSharedFolders>");
    expect(send).toContain("<SupportsNoItemContext>true</SupportsNoItemContext>");
    expect(send).not.toMatch(/client_secret|Bearer /);
    const restored = readFileSync(rollback, "utf8");
    expect(restored).toContain("<Version>1.0.0.4</Version>");
    expect(restored).not.toContain("OnMessageSend");
    expect(surfaces(parse(restored))).toEqual(surfaces(a));
    expect(() => execFileSync(process.execPath, [script, "https://preview.replit.dev", pilot, "--send-checks"],
      { env, stdio: "pipe" })).toThrow();
    expect(readFileSync(pilot, "utf8")).toBe(send);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
