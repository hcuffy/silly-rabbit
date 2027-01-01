import type { Finding, Run } from "@silly-rabbit/shared";
import { randomUUID } from "node:crypto";
import { MongoMemoryServer } from "mongodb-memory-server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeMongo, connectMongo, type MongoConnection } from "../../db/connection.js";
import { FindingRepo } from "../findingRepo.js";
import { RunRepo } from "../runRepo.js";

const nested = `https://outer.example.com/?redirect=${encodeURIComponent("https://fake-user:fake-pass@inner.example.com/")}`;
const plain = "failed at https://fake-user:fake-pass@host.example.com/api";

describe("stored documents carry no URL credentials", () => {
  let mongod: MongoMemoryServer;
  let connection: MongoConnection;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    connection = await connectMongo(mongod.getUri());
  });

  afterAll(async () => {
    await closeMongo(connection);
    await mongod.stop();
  });

  async function storedText(collectionName: string): Promise<string> {
    return JSON.stringify(await connection.db.collection(collectionName).find().toArray());
  }

  it("redacts on run insert, step append and status update", async () => {
    const repo = new RunRepo(connection.db);
    const run: Run = {
      id: randomUUID(),
      charter: plain,
      mode: "charter",
      targetBaseUrl: nested,
      status: "RUNNING",
      startedAt: new Date(),
      stepsUsed: 0,
      llmCallsUsed: 0,
      costUsd: 0,
    };

    await repo.create(run);
    await repo.appendStep(run.id, { index: 0, url: nested, title: plain, observedAt: new Date(), consoleErrorCount: 0, httpErrorCount: 0 });
    await repo.updateStatus(run.id, { error: plain });

    expect(await storedText("runs")).not.toContain("fake-");
    expect((await repo.get(run.id))?.error).toBe("failed at https://host.example.com/api");
  });

  it("redacts on finding upsert through an update pipeline", async () => {
    const repo = new FindingRepo(connection.db);
    const now = new Date();
    const finding: Finding = {
      id: randomUUID(),
      runId: "run-1",
      screenId: "screen-1",
      type: "HTTP_ERROR",
      explanation: plain,
      evidence: { consoleMessages: [plain], networkErrors: [{ url: nested, status: 500 }] },
      dedupKey: "dedup-1",
      status: "NEW",
      createdAt: now,
      updatedAt: now,
    };

    await repo.upsert(finding);
    await repo.upsert({ ...finding, runId: "run-2" });

    expect(await storedText("findings")).not.toContain("fake-");
    expect(await storedText("findings")).toContain("inner.example.com");
  });
});
