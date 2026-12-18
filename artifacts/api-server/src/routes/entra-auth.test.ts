import { describe, expect, it } from "vitest";
import request from "supertest";
import express from "express";
import cookieParser from "cookie-parser";
import entraAuthRouter, { isApprovedMigration } from "./entra-auth";

function createApp() {
  const app = express();
  app.use(cookieParser());
  app.use(entraAuthRouter);
  return app;
}

describe("Azure Entra authentication routes", () => {
  it("permits only an exact administrator-approved legacy identity migration", () => {
    const previousMappings = process.env.ENTRA_APPROVED_MIGRATIONS;
    process.env.ENTRA_APPROVED_MIGRATIONS = JSON.stringify([{
      tenantId: "tenant-1",
      objectId: "object-1",
      email: "agent@example.test",
    }]);
    try {
      expect(isApprovedMigration("tenant-1", "object-1", "AGENT@example.test")).toBe(true);
      expect(isApprovedMigration("tenant-1", "object-2", "agent@example.test")).toBe(false);
      expect(isApprovedMigration("tenant-1", "object-1", "different@example.test")).toBe(false);
      expect(isApprovedMigration("tenant-2", "object-1", "agent@example.test")).toBe(false);
    } finally {
      if (previousMappings === undefined) delete process.env.ENTRA_APPROVED_MIGRATIONS;
      else process.env.ENTRA_APPROVED_MIGRATIONS = previousMappings;
    }
  });

  it("publishes the exact callback URL for the current host", async () => {
    const previousOrigin = process.env.PUBLIC_APP_ORIGIN;
    process.env.PUBLIC_APP_ORIGIN = "https://techdesk.example.test";
    try {
      const response = await request(createApp())
        .get("/auth/entra/config")
        .set("Host", "attacker.example.test")
        .set("X-Forwarded-Proto", "http");

      expect(response.status).toBe(200);
      expect(response.body.redirectUri).toBe("https://techdesk.example.test/api/auth/entra/callback");
      expect(typeof response.body.configured).toBe("boolean");
    } finally {
      if (previousOrigin === undefined) delete process.env.PUBLIC_APP_ORIGIN;
      else process.env.PUBLIC_APP_ORIGIN = previousOrigin;
    }
  });

  it("rejects a callback that lacks the signed-in browser's PKCE state", async () => {
    const response = await request(createApp())
      .get("/auth/entra/callback?code=untrusted-code&state=untrusted-state");

    expect(response.status).toBe(302);
    expect(response.headers.location).toBe("/?authError=entra");
  });

  it.each([
    ["/\\\\evil.example"],
    ["/%255c%255cevil.example"],
  ])("keeps a malicious return path on the application origin: %s", async (returnTo) => {
    const response = await request(createApp())
      .get("/auth/entra/callback?code=untrusted-code&state=untrusted-state")
      .set("Cookie", `entra_return_to=${returnTo}`);

    expect(response.status).toBe(302);
    expect(response.headers.location).toBe("/?authError=entra");
  });
});