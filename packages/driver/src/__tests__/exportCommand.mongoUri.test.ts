import { randomUUID } from "node:crypto";
import { access, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MongoMemoryServer } from "mongodb-memory-server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runExportCommand } from "../playwrightExport/exportCommand.js";
import { closeMongo, connectMongo } from "../runStore.js";
import { SessionRecordingStore } from "../sessionRecordingStore.js";

describe("export reads the session from MONGODB_URI", () => {
  let mongod: MongoMemoryServer;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
  }, 30_000);

  afterAll(async () => {
    await mongod.stop();
  });

  it("exports a recording stored in the database MONGODB_URI names", async () => {
    const uri = new URL(mongod.getUri());
    uri.pathname = "/only-mongodb-uri";
    const connection = await connectMongo(uri.href);
    const sessionId = randomUUID();
    await new SessionRecordingStore(connection.db).create({
      sessionId,
      targetBaseUrl: "https://dev.rabbit.example",
      recordedAt: new Date(),
      steps: [{ action: "navigate", selectorStrategy: "css", value: "https://dev.rabbit.example/locations", timestampOffsetMs: 0 }],
    });
    await closeMongo(connection);
    const directory = await mkdtemp(join(tmpdir(), "silly-rabbit-export-uri-"));

    const [path] = await runExportCommand({ source: sessionId, out: directory, workingDirectory: directory, environment: { MONGODB_URI: uri.href } });

    await expect(access(path ?? "")).resolves.toBeUndefined();
  });
});
