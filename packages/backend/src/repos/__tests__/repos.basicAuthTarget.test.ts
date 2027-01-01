import { randomBytes, randomUUID } from "node:crypto";
import { MongoMemoryServer } from "mongodb-memory-server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeMongo, connectMongo, type MongoConnection } from "../../db/connection.js";
import { SessionRecordingRepo } from "../sessionRecordingRepo.js";
import { TargetProfileRepo } from "../targetProfileRepo.js";

const basicAuthUrl = "http://fake-user:fake-pass@host.example.com/";
const loginUrl = "https://fake-user:fake-pass@login.example.com/";

describe("configured target and login URLs keep their basic-auth credentials", () => {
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

  it("loads a target profile with its base URL intact after create and update", async () => {
    const repo = new TargetProfileRepo(connection.db, randomBytes(32).toString("base64"));
    const id = randomUUID();
    const now = new Date();

    await repo.create({ id, name: "basic", baseUrl: basicAuthUrl, loginUrl, allowedDomains: ["host.example.com"], createdAt: now, updatedAt: now });
    expect((await repo.get(id))?.baseUrl).toBe(basicAuthUrl);
    expect((await repo.get(id))?.loginUrl).toBe(loginUrl);

    await repo.update(id, { baseUrl: `${basicAuthUrl}app`, loginUrl: `${loginUrl}sign-in` });
    expect((await repo.get(id))?.baseUrl).toBe(`${basicAuthUrl}app`);
    expect((await repo.get(id))?.loginUrl).toBe(`${loginUrl}sign-in`);
  });

  it("loads a session recording with its target base URL intact and its steps redacted", async () => {
    const repo = new SessionRecordingRepo(connection.db);
    const sessionId = randomUUID();

    await repo.create({
      sessionId,
      targetBaseUrl: basicAuthUrl,
      recordedAt: new Date(),
      steps: [{ action: "navigate", value: basicAuthUrl, selectorStrategy: "css", timestampOffsetMs: 0 }],
      networkCaptures: [],
    });

    const stored = await connection.db.collection("sessionRecordings").find().toArray();
    expect(stored[0]?.targetBaseUrl).toBe(basicAuthUrl);
    expect(JSON.stringify(stored[0]?.steps)).not.toContain("fake-");
  });
});
