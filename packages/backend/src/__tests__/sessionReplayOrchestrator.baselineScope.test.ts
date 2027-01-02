import type { AnthropicLike } from "@silly-rabbit/engine";
import { DISABLED_AUDIT_CONFIG } from "@silly-rabbit/shared";
import { randomUUID } from "node:crypto";
import { MongoMemoryServer } from "mongodb-memory-server";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeMongo, connectMongo, type MongoConnection } from "../db/connection.js";
import { BaselineRepo } from "../repos/baselineRepo.js";
import { FindingRepo } from "../repos/findingRepo.js";
import { SessionReplayRunRepo } from "../repos/sessionReplayRunRepo.js";
import { runSessionReplay } from "../sessionReplayOrchestrator.js";

const PLAIN = "<h1>Locations</h1><p>All locations are listed</p>";
const DIALOG = `${PLAIN}<div role="dialog" aria-label="Session expired"><p>Please sign in again</p></div>`;

const unavailableJudge: AnthropicLike = {
  messages: {
    create: () => {
      throw new Error("judge unavailable");
    },
  },
};

describe("runSessionReplay — page baselines and login identity", () => {
  let browser: Browser;
  let mongod: MongoMemoryServer;
  let connection: MongoConnection;

  beforeAll(async () => {
    browser = await chromium.launch();
    mongod = await MongoMemoryServer.create();
    connection = await connectMongo(mongod.getUri());
  });

  afterAll(async () => {
    await browser.close();
    await closeMongo(connection);
    await mongod.stop();
  });

  async function replay(url: string, body: string, loginIdentity?: string) {
    const page = await browser.newPage();
    await page.route(`${url}**`, (route) => route.fulfill({ contentType: "text/html", body: `<html><body>${body}</body></html>` }));
    const runId = randomUUID();
    const summary = await runSessionReplay(
      {
        page,
        runId,
        sessionRecording: {
          sessionId: randomUUID(),
          targetBaseUrl: url,
          recordedAt: new Date(),
          steps: [{ action: "navigate", selectorStrategy: "css", value: url, timestampOffsetMs: 0 }],
        },
      },
      {
        baselineRepo: new BaselineRepo(connection.db),
        findingRepo: new FindingRepo(connection.db),
        sessionReplayRunRepo: new SessionReplayRunRepo(connection.db),
        judgeClientFactory: () => unavailableJudge,
        allowedDomains: [new URL(url).host],
        productionUrlPatterns: [],
        loginIdentity,
        audit: DISABLED_AUDIT_CONFIG,
      },
    );
    await page.close();
    return { findings: summary.findings, learned: await connection.db.collection("baselines").countDocuments({ runId }) };
  }

  it("flags a dialog that appears on an already baselined page", async () => {
    await replay("https://dialog.local/", PLAIN);

    const second = await replay("https://dialog.local/", DIALOG);

    expect(second.learned).toBe(0);
    expect(second.findings).toMatchObject([{ type: "STATE_DIVERGENCE", origin: "session-replay" }]);
  });

  it("keeps two login identities separate", async () => {
    await replay("https://identity.local/", PLAIN, "admin");

    const other = await replay("https://identity.local/", `${PLAIN}<button>Manage users</button>`, "basic");

    expect(other.learned).toBe(1);
    expect(other.findings).toEqual([]);
  });
});
