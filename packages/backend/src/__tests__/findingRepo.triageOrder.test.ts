import type { Finding } from "@silly-rabbit/shared";
import { randomUUID } from "node:crypto";
import { MongoMemoryServer } from "mongodb-memory-server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeMongo, connectMongo, type MongoConnection } from "../db/connection.js";
import { FindingRepo } from "../repos/findingRepo.js";

function makeFinding(label: string, overrides: Partial<Finding>): Finding {
  return {
    id: randomUUID(),
    runId: "run",
    screenId: label,
    type: "STATE_DIVERGENCE",
    evidence: {},
    dedupKey: label,
    status: "NEW",
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    ...overrides,
  };
}

describe("FindingRepo triage order", () => {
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

  it("lists new regressions before recurring, known and dismissed findings, most severe first", async () => {
    const repo = new FindingRepo(connection.db);
    const seeded = [
      makeFinding("dismissed-critical", { status: "DISMISSED", severity: "CRITICAL" }),
      makeFinding("known-critical", { status: "RECURRING", verdict: "KNOWN", severity: "CRITICAL" }),
      makeFinding("recurring-high", { status: "RECURRING", severity: "HIGH" }),
      makeFinding("new-low", { severity: "LOW" }),
      makeFinding("new-high-review", { severity: "HIGH", verdict: "NEEDS_HUMAN" }),
      makeFinding("new-high-regression", { severity: "HIGH", verdict: "REGRESSION" }),
    ];
    for (const finding of seeded) {
      await repo.upsert(finding);
    }

    const listed = await repo.listByRun("run");

    expect(listed.map((finding) => finding.screenId)).toEqual([
      "new-high-regression",
      "new-high-review",
      "new-low",
      "recurring-high",
      "known-critical",
      "dismissed-critical",
    ]);
  });
});
