import { recurFinding } from "@silly-rabbit/engine";
import type { Finding, Run } from "@silly-rabbit/shared";
import { randomUUID } from "node:crypto";
import { access, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MongoMemoryServer } from "mongodb-memory-server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { deleteRunCascade } from "../cascadeDelete.js";
import { closeMongo, connectMongo, type MongoConnection } from "../db/connection.js";
import { FindingRepo } from "../repos/findingRepo.js";
import { RunRepo } from "../repos/runRepo.js";
import { TestRunRepo } from "../repos/testRunRepo.js";

function makeFinding(overrides: Partial<Finding> = {}): Finding {
  return {
    id: randomUUID(),
    runId: randomUUID(),
    screenId: "screen-1",
    type: "CONSOLE_ERROR",
    evidence: {},
    dedupKey: `dedup-${randomUUID()}`,
    status: "NEW",
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function makeRun(id: string): Run {
  return {
    id,
    charter: "test the locations flow",
    mode: "charter",
    targetBaseUrl: "http://mock.local",
    status: "COMPLETED",
    startedAt: new Date(),
    stepsUsed: 1,
    llmCallsUsed: 0,
    costUsd: 0,
  };
}

describe("finding occurrences across runs", () => {
  let mongod: MongoMemoryServer;
  let connection: MongoConnection;
  let findingRepo: FindingRepo;
  let runRepo: RunRepo;
  let testRunRepo: TestRunRepo;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    connection = await connectMongo(mongod.getUri());
    findingRepo = new FindingRepo(connection.db);
    runRepo = new RunRepo(connection.db);
    testRunRepo = new TestRunRepo(connection.db);
    await findingRepo.ensureIndexes();
  }, 30_000);

  afterAll(async () => {
    await closeMongo(connection);
    await mongod.stop();
  });

  it("upsert of a repeated dedupKey with a fresh id keeps the original id, run and human verdict", async () => {
    const original = makeFinding({ humanVerdict: "confirmed_issue" });
    await findingRepo.upsert(original);
    const repeat = makeFinding({ dedupKey: original.dedupKey });

    const persisted = await findingRepo.upsert(repeat);

    expect(persisted).toMatchObject({
      id: original.id,
      runId: original.runId,
      runIds: [original.runId, repeat.runId],
      humanVerdict: "confirmed_issue",
    });
    expect(await findingRepo.listByRun(original.runId)).toHaveLength(1);
    expect(await findingRepo.listByRun(repeat.runId)).toHaveLength(1);
  });

  it("enforces a unique dedupKey", async () => {
    const indexes = await connection.db.collection("findings").indexes();
    expect(indexes.find((index) => index.name === "dedupKey_1")?.unique).toBe(true);
  });

  it("leaves no orphan when two runs release the same finding concurrently", async () => {
    for (let attempt = 0; attempt < 50; attempt++) {
      const [firstRunId, secondRunId] = [randomUUID(), randomUUID()];
      const finding = makeFinding({ runId: firstRunId });
      await findingRepo.upsert(finding);
      await findingRepo.upsert({ ...finding, runIds: [firstRunId, secondRunId] });

      await Promise.all([findingRepo.releaseRuns([firstRunId]), findingRepo.releaseRuns([secondRunId])]);

      expect(await findingRepo.get(finding.id)).toBeNull();
    }
  }, 30_000);

  it("keeps a finding dismissed when a pre-dismissal snapshot is upserted", async () => {
    const snapshot = await findingRepo.upsert(makeFinding());
    await findingRepo.upsert({ ...snapshot, status: "DISMISSED" });
    const evidence = { consoleMessages: ["$status", "$$ROOT"] };

    const persisted = await findingRepo.upsert(recurFinding(snapshot, { runId: randomUUID(), seenAt: new Date(), evidence }));

    expect(persisted.status).toBe("DISMISSED");
  });

  it("does not bring a deleted run back from a stale snapshot", async () => {
    const [deletedRunId, keptRunId, activeRunId] = [randomUUID(), randomUUID(), randomUUID()];
    const finding = makeFinding({ runId: deletedRunId });
    await findingRepo.upsert(finding);
    const snapshot = await findingRepo.upsert({ ...finding, runIds: [deletedRunId, keptRunId] });
    await findingRepo.releaseRuns([deletedRunId]);

    const persisted = await findingRepo.upsert(recurFinding(snapshot, { runId: activeRunId, seenAt: new Date(), evidence: {} }));

    expect(persisted).toMatchObject({ runId: keptRunId, runIds: [keptRunId, activeRunId] });
  });

  it("deletes a finding only with its last occurrence, keeping baseline screenshots", async () => {
    const directory = await mkdtemp(join(tmpdir(), "silly-rabbit-occurrences-"));
    const baselinePath = join(directory, "baseline-screen-1.png");
    const screenshotPath = join(directory, "finding.png");
    await writeFile(baselinePath, "baseline");
    await writeFile(screenshotPath, "current");
    const firstRunId = randomUUID();
    const secondRunId = randomUUID();
    await runRepo.create(makeRun(firstRunId));
    await runRepo.create(makeRun(secondRunId));
    const finding = makeFinding({ runId: firstRunId, screenshotPath, beforeScreenshotPath: baselinePath });
    await findingRepo.upsert(finding);
    await findingRepo.upsert({ ...finding, runIds: [firstRunId, secondRunId] });
    const deps = { runRepo, testRunRepo, findingRepo };

    expect(await deleteRunCascade(firstRunId, deps)).toMatchObject({ deletedFindings: 0 });
    expect(await findingRepo.get(finding.id)).toMatchObject({ runId: secondRunId, runIds: [secondRunId] });
    await expect(access(screenshotPath)).resolves.toBeUndefined();

    expect(await deleteRunCascade(secondRunId, deps)).toMatchObject({ deletedFindings: 1 });
    expect(await findingRepo.get(finding.id)).toBeNull();
    await expect(access(screenshotPath)).rejects.toThrow();
    await expect(access(baselinePath)).resolves.toBeUndefined();
  });
});
