import type { Finding, SessionRecording } from "@silly-rabbit/shared";
import { DEFAULT_AUDIT_CONFIG } from "@silly-rabbit/shared";
import { randomUUID } from "node:crypto";
import { MongoMemoryServer } from "mongodb-memory-server";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeMongo, connectMongo, type MongoConnection } from "../db/connection.js";
import { BaselineRepo } from "../repos/baselineRepo.js";
import { FindingRepo } from "../repos/findingRepo.js";
import { SessionReplayRunRepo } from "../repos/sessionReplayRunRepo.js";
import { runSessionReplay } from "../sessionReplayOrchestrator.js";

const URL = "http://replay-a11y.local/";

function body(dialogButtons: number): string {
  const added = "<button></button>".repeat(dialogButtons);
  return `<html lang="en"><head><title>Page</title></head><body><main><h1>Title</h1><button></button>
    <button aria-label="Open" onclick='this.insertAdjacentHTML("afterend", "<div>${added}</div>")'>Open</button></main></body></html>`;
}

describe("runSessionReplay — accessibility across steps (real chromium + Mongo)", () => {
  let browser: Browser;
  let mongod: MongoMemoryServer;
  let connection: MongoConnection;

  beforeAll(async () => {
    browser = await chromium.launch();
    mongod = await MongoMemoryServer.create();
    connection = await connectMongo(mongod.getUri());
  }, 30_000);

  afterAll(async () => {
    await browser.close();
    await closeMongo(connection);
    await mongod.stop();
  });

  async function replay(dialogButtons: number): Promise<Finding> {
    const findingRepo = new FindingRepo(connection.db);
    const page = await browser.newPage();
    await page.route(`${URL}**`, (route) => route.fulfill({ contentType: "text/html", body: body(dialogButtons) }));
    const sessionRecording: SessionRecording = {
      sessionId: randomUUID(),
      targetBaseUrl: URL,
      recordedAt: new Date(),
      steps: [
        { action: "navigate", selectorStrategy: "css", value: URL, timestampOffsetMs: 0 },
        { action: "click", selectorStrategy: "role", role: "button", accessibleName: "Open", timestampOffsetMs: 500 },
      ],
    };
    const runId = randomUUID();
    await runSessionReplay(
      { page, sessionRecording, runId },
      {
        baselineRepo: new BaselineRepo(connection.db),
        findingRepo,
        sessionReplayRunRepo: new SessionReplayRunRepo(connection.db),
        judgeClientFactory: () => ({ messages: { create: () => Promise.reject(new Error("no model")) } }),
        allowedDomains: ["replay-a11y.local"],
        productionUrlPatterns: [],
        audit: { ...DEFAULT_AUDIT_CONFIG, securityEnabled: false, performanceEnabled: false },
      },
    );
    await page.close();
    const persisted = await findingRepo.findByRunIds([runId]);
    return persisted.find((finding) => finding.audit?.rule === "button-link-name-missing")!;
  }

  it("persists violations revealed by a later step and keeps them known on the next run", async () => {
    const first = await replay(2);
    const repeated = await replay(2);
    const grown = await replay(3);

    expect(first).toMatchObject({ type: "ACCESSIBILITY", status: "NEW" });
    expect(first.audit?.elements).toHaveLength(3);
    expect(first.audit?.summary).toMatch(/^3 /);
    expect(repeated).toMatchObject({ status: "RECURRING", verdict: "KNOWN" });
    expect(grown).toMatchObject({ status: "NEW", verdict: "REGRESSION" });
    expect(grown.audit?.elements).toHaveLength(4);
  }, 60_000);
});
