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
