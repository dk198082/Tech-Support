import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Inject a fake authenticated session before every test file so that
    // protected routes return real responses, not 401s.
    setupFiles: ["./src/test/setup.ts"],
  },
});
