import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";

vi.mock("../lib/ai-summarizer", () => ({
  summariseEmail: vi.fn(),
  summariseLatestUpdate: vi.fn(),
}));

import app from "../app";
import { summariseEmail } from "../lib/ai-summarizer";

describe("POST /api/cases/draft-summary", () => {
  beforeEach(() => {
    vi.mocked(summariseEmail).mockReset();
  });

  it("drafts a case summary with the shared AI summarizer", async () => {
    vi.mocked(summariseEmail).mockResolvedValue({
      prose: "The tester stops during startup with error E-42, preventing production testing.",
      entities: null,
    });

    const response = await request(app)
      .post("/api/cases/draft-summary")
      .send({
        title: "Tester stops during startup",
        notes: "Stops on boot with E-42. Production cannot test parts.",
      });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      summary: "The tester stops during startup with error E-42, preventing production testing.",
    });
    expect(summariseEmail).toHaveBeenCalledWith({
      subject: "Tester stops during startup",
      bodyText: "Stops on boot with E-42. Production cannot test parts.",
    });
  });

  it("keeps the manual summary intact when AI is unavailable", async () => {
    vi.mocked(summariseEmail).mockResolvedValue({ prose: null, entities: null });

    const response = await request(app)
      .post("/api/cases/draft-summary")
      .send({
        title: "Tester stops during startup",
        notes: "Manual summary remains in the browser.",
      });

    expect(response.status).toBe(503);
    expect(response.body.error).toMatch(/existing summary was not changed/i);
  });
});