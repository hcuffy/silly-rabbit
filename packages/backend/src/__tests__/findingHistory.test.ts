import { recurFinding } from "@silly-rabbit/engine";
import { computeFindingStats, type Finding } from "@silly-rabbit/shared";
import dayjs from "dayjs";
import { randomUUID } from "node:crypto";
import { MongoMemoryServer } from "mongodb-memory-server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeMongo, connectMongo, type MongoConnection } from "../db/connection.js";
import { FindingRepo } from "../repos/findingRepo.js";

function makeRegression(): Finding {
  const now = dayjs().toDate();
  return {
    id: randomUUID(),
    runId: randomUUID(),
    screenId: "screen-1",
    type: "STATE_DIVERGENCE",
    verdict: "REGRESSION",
    evidence: { ariaSnapshot: "first sighting" },
    dedupKey: `dedup-${randomUUID()}`,
    status: "NEW",
    createdAt: now,
    updatedAt: now,
  };
}

describe("per-run finding history", () => {
  let mongod: MongoMemoryServer;
  let connection: MongoConnection;
  let findingRepo: FindingRepo;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    connection = await connectMongo(mongod.getUri());
    findingRepo = new FindingRepo(connection.db);
    await findingRepo.ensureIndexes();
  }, 30_000);

  afterAll(async () => {
    await closeMongo(connection);
    await mongod.stop();
  });

  async function seeTwice() {
    const first = await findingRepo.upsert(makeRegression());
    const secondRunId = randomUUID();
    const recurred = recurFinding(first, { runId: secondRunId, seenAt: dayjs().toDate(), evidence: { ariaSnapshot: "second sighting" } });
    await findingRepo.upsert(recurred);
    return { first, firstRunId: first.runId, secondRunId };
  }

  it("keeps the discovering run's status, verdict, evidence and counts after a later run sees the finding again", async () => {
    const { firstRunId, secondRunId } = await seeTwice();

    const firstRunFindings = await findingRepo.listByRun(firstRunId);
    const secondRunFindings = await findingRepo.listByRun(secondRunId);

    expect(firstRunFindings).toMatchObject([{ status: "NEW", verdict: "REGRESSION", evidence: { ariaSnapshot: "first sighting" } }]);
    expect(computeFindingStats(firstRunFindings)).toEqual({ newCount: 1, suppressedCount: 0 });
    expect(secondRunFindings).toMatchObject([{ status: "RECURRING", verdict: "KNOWN" }]);
    expect(computeFindingStats(secondRunFindings)).toEqual({ newCount: 0, suppressedCount: 1 });
  });

  it("applies human triage to every run, and undoing it restores each run's own history", async () => {
    const { first, firstRunId, secondRunId } = await seeTwice();

    await findingRepo.restoreTriage(first.id, { status: "DISMISSED" });
    expect((await findingRepo.listByRun(firstRunId))[0]?.status).toBe("DISMISSED");

    await findingRepo.restoreTriage(first.id, { status: "RECURRING" });
    expect((await findingRepo.listByRun(firstRunId))[0]?.status).toBe("NEW");
    expect((await findingRepo.listByRun(secondRunId))[0]?.status).toBe("RECURRING");
  });

  it("shows a finding stored before history existed as new on the run that discovered it", async () => {
    const legacy = { ...makeRegression(), status: "RECURRING" as const, verdict: "KNOWN" as const };
    const { id, ...document } = legacy;
    await connection.db.collection<{ _id: string }>("findings").insertOne({ _id: id, ...document });

    const [shown] = await findingRepo.listByRun(legacy.runId);

    expect(shown?.status).toBe("NEW");
    expect(shown?.verdict).toBeUndefined();
  });

  it("removes a released run's history", async () => {
    const { firstRunId, secondRunId } = await seeTwice();

    await findingRepo.releaseRuns([firstRunId]);

    const occurrences = await connection.db
      .collection("findingOccurrences")
      .find({ runId: { $in: [firstRunId, secondRunId] } })
      .toArray();
    expect(occurrences.map((occurrence) => occurrence.runId as string)).toEqual([secondRunId]);
  });
});
