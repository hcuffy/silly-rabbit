import type { Finding } from "@silly-rabbit/shared";
import { MongoMemoryServer } from "mongodb-memory-server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeMongo, connectMongo, type MongoConnection } from "../db/connection.js";
import { FindingRepo } from "../repos/findingRepo.js";

function crossOriginSlowRequest(): Finding {
  return {
    id: "8d6b5d1a-5c3e-4f3a-9d57-2f7a1c4b9e10",
    runId: "run-1",
    screenId: "screen-a",
    type: "PERFORMANCE",
    severity: "MEDIUM",
    audit: {
      rule: "slow-request",
      origin: "https://app.example.com",
      summary: "GET https://api.example.com/slow took 5000 ms (threshold 2000 ms)",
    },
    evidence: {},
    dedupKey: "perf-dedup-1",
    status: "NEW",
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-01T00:00:00Z"),
  };
}

describe("FindingRepo.findForScreensAndAuditOrigins", () => {
  let mongod: MongoMemoryServer;
  let connection: MongoConnection;
  let repo: FindingRepo;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    connection = await connectMongo(mongod.getUri());
    repo = new FindingRepo(connection.db);
    await repo.upsert(crossOriginSlowRequest());
  }, 30_000);

  afterAll(async () => {
    await closeMongo(connection);
    await mongod.stop();
  });

  it("finds a cross-origin audit finding created on screen A when only screen B of the same page origin is visited", async () => {
    const found = await repo.findForScreensAndAuditOrigins(["screen-b"], ["https://app.example.com"]);

    expect(found.map((finding) => finding.dedupKey)).toEqual(["perf-dedup-1"]);
  });

  it("does not return it for a run that visited only the request's origin or an unrelated origin", async () => {
    expect(await repo.findForScreensAndAuditOrigins(["screen-b"], ["https://api.example.com"])).toEqual([]);
    expect(await repo.findForScreensAndAuditOrigins(["screen-b"], ["https://other.example"])).toEqual([]);
  });

  it("still returns findings stored on a visited screen", async () => {
    const found = await repo.findForScreensAndAuditOrigins(["screen-a"], []);

    expect(found).toHaveLength(1);
  });
});
