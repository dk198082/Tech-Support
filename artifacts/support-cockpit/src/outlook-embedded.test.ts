import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
// Vitest stubs CSS imports; read the source from the package test working dir.
const css = readFileSync("src/outlook-embedded.css", "utf8");

describe("Outlook responsive styles", () => {
  it("scopes every selector to the embedded document, leaving desktop styles untouched", () => {
    const source = css.replace(/\/\*[\s\S]*?\*\//g, "");
    const selectors = [...source.matchAll(/([^{}]+)\{/g)]
      .map(match => match[1].trim())
      .filter(selector => !selector.startsWith("@"));
    expect(selectors.length).toBeGreaterThan(10);
    for (const selector of selectors) {
      for (const part of selector.split(",")) {
        expect(part.trim()).toMatch(/^html\[data-outlook-workspace\] /);
      }
    }
  });

  it("uses actual column containers and limits smaller summary text to narrow/medium case widths", () => {
    expect(css).toContain("container: td-home / inline-size");
    expect(css).toContain("container: td-case / inline-size");
    for (const width of [559, 719, 959]) expect(css).toContain(`max-width: ${width}px`);
    expect(css).not.toMatch(/font(?:-family)?:/);
    expect(css).toMatch(/@container td-case \(max-width: 959px\) \{\s*html\[data-outlook-workspace\] \.td-overview/);
    expect(css).toContain("--td-copy-size: 13px");
    expect(css).toContain("--td-copy-size: 12px");
    for (const selector of [".td-overview textarea", ".td-case-log .text-sm", '[data-testid="attachments-tab"] .text-xs']) {
      expect(css).toContain(selector);
    }
    expect(css).toContain('[data-testid="card-next-action"]');
    expect(css).toContain('[data-testid="card-target"]');
  });

  it("keeps all three case tabs on one line without a horizontal scroller", () => {
    expect(css).toMatch(/\.td-case-tabs \{\s*display: grid;[\s\S]*?overflow: visible;/);
    expect(css).toMatch(/\.td-case-tabs \[role="tab"\] span \{\s*white-space: nowrap;/);
    expect(css).toContain(".td-tab-label-full { display: none; }");
    expect(css).toContain(".td-tab-label-compact { display: inline; }");
    expect(css).toContain('.td-case-tabs [role="tab"] > svg { display: none; }');
  });

  it("scales the entire customer/contact/asset section including labels and editable values", () => {
    expect(css).toMatch(/\.td-case-fields \.td-case-field-label \{\s*color: #334155;\s*font-weight: 700;/);
    expect(css).toMatch(/\.td-case-fields,\s*html\[data-outlook-workspace\] \.td-case-fields \.text-sm,[\s\S]*?font-size: var\(--td-copy-size\)/);
    expect(css).toMatch(/\.td-case-fields \.text-xs,[\s\S]*?font-size: 11px/);
    for (const size of ["13px", "12px"]) {
      expect(css).toMatch(new RegExp(`\\.td-case-fields,[^{]*\\{\\s*--td-copy-size: ${size}`));
    }
  });
});
