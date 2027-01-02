import type { Baseline } from "@silly-rabbit/shared";
import { MongoMemoryServer } from "mongodb-memory-server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeMongo, connectMongo, type MongoConnection } from "../db/connection.js";
import { BaselineRepo } from "../repos/baselineRepo.js";

function baseline(screenId: string, pageId?: string): Baseline {
  return { screenId, pageId, fingerprint: "f", ariaSnapshotMasked: "- main", capturedAt: new Date(), runId: "run-1" };
}

describe("BaselineRepo.getByPageIds", () => {
  let server: MongoMemoryServer;
  let connection: MongoConnection;

  beforeAll(async () => {
    server = await MongoMemoryServer.create();
    connection = await connectMongo(server.getUri());
  });

  afterAll(async () => {
    await closeMongo(connection);
    await server.stop();
  });

  it("returns every state of a page, including a plain baseline saved without a page id", async () => {
    const repo = new BaselineRepo(connection.db);
    await Promise.all([baseline("page"), baseline("dialog", "page"), baseline("elsewhere", "other")].map((entry) => repo.upsert(entry)));

    const found = await repo.getByPageIds(["page"]);

    expect(found.map((entry) => entry.screenId).toSorted((first, second) => first.localeCompare(second))).toEqual(["dialog", "page"]);
  });
});
