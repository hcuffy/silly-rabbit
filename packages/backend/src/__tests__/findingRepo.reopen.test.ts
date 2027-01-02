import type { Finding } from "@silly-rabbit/shared";
import { randomUUID } from "node:crypto";
import { MongoClient } from "mongodb";
import { MongoMemoryServer } from "mongodb-memory-server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FindingRepo } from "../repos/findingRepo.js";

const DISMISSED_AT = new Date("2027-01-01T00:00:00Z");

function finding(overrides: Partial<Finding> = {}): Finding {
  return {
    id: randomUUID(),
    runId: "run-1",
    screenId: "screen",
    type: "ACCESSIBILITY",
    evidence: {},
    dedupKey: randomUUID(),
    status: "DISMISSED",
    humanVerdict: "intended_behavior",
    createdAt: DISMISSED_AT,
    updatedAt: DISMISSED_AT,
    ...overrides,
  };
}

describe("FindingRepo.upsert — dismissed accessibility findings", () => {
  let server: MongoMemoryServer;
  let client: MongoClient;
  let repo: FindingRepo;

  beforeAll(async () => {
    server = await MongoMemoryServer.create();
    client = await MongoClient.connect(server.getUri());
    repo = new FindingRepo(client.db("reopen"));
  });

  afterAll(async () => {
    await client.close();
    await server.stop();
  });

  function regression(dismissed: Finding, updatedAt: Date): Finding {
    return { ...dismissed, status: "NEW", verdict: "REGRESSION", humanVerdict: undefined, updatedAt };
  }

  it("reopens when a later run found new violations", async () => {
    const dismissed = await repo.upsert(finding());

    const reopened = await repo.upsert(regression(dismissed, new Date("2027-01-02T00:00:00Z")));

    expect(reopened.status).toBe("NEW");
    expect(reopened.humanVerdict).toBeUndefined();
  });

  it("keeps a dismissal made after the run sighted the finding", async () => {
    const dismissed = await repo.upsert(finding());

    const stale = await repo.upsert(regression(dismissed, new Date("2026-12-31T00:00:00Z")));

    expect(stale).toMatchObject({ status: "DISMISSED", humanVerdict: "intended_behavior" });
  });
});
