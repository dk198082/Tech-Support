import { expect, test } from "@playwright/test";
import { attack, payloads, readable } from "./payloads";

// Intercept at context scope so frames/popups are covered too. Record attempts
// BEFORE aborting: abort is containment, never the reason a test passes.
test("request and script probes detect an unsanitized positive control", async ({ context, page }) => {
  const requests: string[] = [];
  const executions: string[] = [];
  await context.route("**/*", route => {
    requests.push(route.request().url());
    return route.abort();
  });
  await context.exposeBinding("__reportEmailExecution", (_source, value: string) => executions.push(value));
  await page.setContent(`<img src="https://email-attacker.invalid/control"><script>${attack}</script>`);
  await expect.poll(() => requests).toContain("https://email-attacker.invalid/control");
  await expect.poll(() => executions).toEqual(["payload"]);
});

for (const renderer of ["cockpit", "companion"] as const) {
  for (const payload of payloads) {
    test(`${renderer}: blocks ${payload.name}`, async ({ page, context }) => {
      const requests: string[] = [];
      const executions: string[] = [];
      const dialogs: string[] = [];
      const popups: string[] = [];
      const pageErrors: string[] = [];
      await context.exposeBinding("__reportEmailExecution", (_source, value: string) => executions.push(value));
      page.on("dialog", dialog => { dialogs.push(dialog.message()); void dialog.dismiss(); });
      page.on("pageerror", error => pageErrors.push(error.message));
      context.on("page", popup => popups.push(popup.url()));

      await page.goto("/");
      await page.waitForFunction(() => typeof window.renderEmail === "function");

      // Bootstrap is finished. Observe every subsequent HTTP request, including
      // same-origin URLs, rather than just a list of known attacker hosts.
      // No host CSP is installed: the cockpit must stand on its sanitizer alone.
      await context.route("**/*", route => {
        requests.push(`${route.request().resourceType()} ${route.request().url()}`);
        return route.abort();
      });
      await page.evaluate(({ renderer, body }) => window.renderEmail(renderer, body), {
        renderer, body: readable + payload.html,
      });

      const root = page.getByTestId("email-under-test");
      const content = renderer === "cockpit" ? root : page.frameLocator('[data-testid="email-under-test"]').locator("body");
      await expect(content.getByText("Readable introduction", { exact: true })).toBeVisible();
      await expect(content.locator("td")).toContainText(["Results"]);
      await expect(content.locator("td").first()).toHaveAttribute("colspan", "2");
      await expect(content.locator("li")).toHaveText(["Follow-up"]);
      await expect(content.locator("blockquote")).toHaveText("Earlier correspondence");
      await expect(content.getByText("Readable introduction", { exact: true })).toHaveCSS("font-weight", "700");
      for (const [label, href] of [["Safe guide", "https://example.test/guide"], ["Email support", "mailto:help@example.test"]]) {
        const link = content.getByRole("link", { name: label, exact: true });
        await expect(link).toHaveAttribute("href", href);
        await expect(link).toHaveAttribute("target", "_blank");
        await expect(link).toHaveAttribute("rel", "noopener noreferrer");
      }
      await expect(content.locator("script,img,picture,source,iframe,object,embed,svg,math,video,audio,form,input,link,style,meta,base")).toHaveCount(0);
      expect(await content.evaluate(element => Array.from(element.querySelectorAll("*")).flatMap(node =>
        Array.from(node.attributes).filter(attr => /^on/i.test(attr.name) || ["src", "srcset", "background", "ping"].includes(attr.name)).map(attr => attr.name),
      ))).toEqual([]);

      if (renderer === "companion") {
        await expect(root).toHaveAttribute("sandbox", "allow-popups allow-popups-to-escape-sandbox");
        const frame = page.frameLocator('[data-testid="email-under-test"]');
        await expect(frame.locator('meta[http-equiv="Content-Security-Policy"]')).toHaveAttribute("content", "default-src 'none'; style-src 'unsafe-inline'");
        await expect(frame.locator("base")).toHaveAttribute("target", "_blank");
        // Verify the real srcDoc has an opaque origin from the host's viewpoint;
        // do not grant allow-same-origin just to inspect it.
        expect(await root.evaluate(element => (element as HTMLIFrameElement).contentDocument === null)).toBe(true);
      }
      await content.hover();
      if (payload.name.startsWith("scripts")) {
        await content.getByText("Hover and click me", { exact: true }).hover();
        await content.getByText("Hover and click me", { exact: true }).click();
        await content.getByText("Unsafe link", { exact: true }).click();
        await content.getByText("Data link", { exact: true }).click();
      }
      // Allow deferred loads, iframe parsing and event handlers to run. This is
      // deliberately a bounded observation window, not a networkidle assertion
      // that might pass immediately because intercepted requests were aborted.
      await page.waitForTimeout(750);
      expect(requests, "Email rendering attempted network access").toEqual([]);
      expect(executions, "Email code executed in a frame or host").toEqual([]);
      expect(dialogs).toEqual([]);
      expect(popups).toEqual([]);
      expect(pageErrors).toEqual([]);
      expect(await content.evaluate(element =>
        Boolean((element.ownerDocument.defaultView as Window & { __emailSecurityExecuted?: boolean }).__emailSecurityExecuted),
      )).toBe(false);
      await expect(page).toHaveURL("http://127.0.0.1:5198/");
    });
  }
}
