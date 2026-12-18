import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  testMatch: "*.spec.ts",
  fullyParallel: true,
  workers: 2,
  retries: 0,
  reporter: "list",
  outputDir: "../../generated-artifacts/email-security",
  use: {
    baseURL: "http://127.0.0.1:5198",
    serviceWorkers: "block",
    trace: "retain-on-failure",
  },
  projects: [{
    name: "chromium",
    use: {
      browserName: "chromium",
      launchOptions: {
        // Replit supplies Chromium; elsewhere use Playwright's installed browser.
        executablePath: process.env.EMAIL_SECURITY_CHROMIUM_PATH || undefined,
      },
    },
  }],
  webServer: {
    command: "pnpm exec vite --config email-security/vite.config.ts",
    url: "http://127.0.0.1:5198",
    reuseExistingServer: false,
  },
});
