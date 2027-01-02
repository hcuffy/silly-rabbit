import { randomUUID } from "node:crypto";
import { access, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MongoMemoryServer } from "mongodb-memory-server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { main } from "../cli.js";
import { closeMongo, connectMongo, type RunStoreConnection } from "../runStore.js";

describe("cli persists results to the shared store", () => {
  let mongod: MongoMemoryServer;
  let connection: RunStoreConnection;
  let databaseCount = 0;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
  }, 30_000);

  afterAll(async () => {
    delete process.env.MONGO_URI;
    delete process.env.MONGODB_URI;
    await mongod.stop();
    process.exitCode = undefined;
    vi.restoreAllMocks();
  });

  beforeEach(() => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    delete process.env.MONGO_URI;
    delete process.env.MONGODB_URI;
  });

  function databaseUri(): string {
    const uri = new URL(mongod.getUri());
    uri.pathname = `/shared-${++databaseCount}`;
    return uri.href;
  }

  async function runCharter(statePath: string, outputDirectory: string, variant = "baseline") {
    const flags = ["--charter", "test the locations flow", "--run", randomUUID(), "--variant", variant, "--no-video"];
    await main([...flags, "--state", statePath, "--out", outputDirectory]);
  }

  async function freshDirectory() {
    const directory = await mkdtemp(join(tmpdir(), "silly-rabbit-shared-"));
    return { directory, statePath: join(directory, "driver-state.json") };
  }

  it("stores baselines and findings under the dashboard run id instead of the local file", async () => {
    const uri = databaseUri();
    process.env.MONGODB_URI = uri;
    const { directory, statePath } = await freshDirectory();

    await runCharter(statePath, directory);
    await runCharter(statePath, directory, "changed-regression");

    connection = await connectMongo(uri);
    const runs = await connection.db.collection("runs").find().sort({ startedAt: 1 }).toArray();
    const findings = await connection.db.collection("findings").find().toArray();
    expect(await connection.db.collection("baselines").countDocuments()).toBe(1);
    expect(findings.map((finding) => finding.runId as unknown)).toContain(runs[1]?._id);
    await expect(access(statePath)).rejects.toThrow();
    await closeMongo(connection);
  });

  it("carries an existing local baseline into the shared store so a regression is still reported", async () => {
    const { directory, statePath } = await freshDirectory();
    process.env.MONGO_URI = "mongodb://127.0.0.1:1/unused";
    const { runCharterAgainstLocalStore } = await import("../charterLocalRun.js");
    await runCharterAgainstLocalStore({
      charter: "test the locations flow",
      runId: "local-only",
      statePath,
      outputDirectory: directory,
      judgeClientFactory: () => {
        throw new Error("no judge for a baseline run");
      },
    });
    const uri = databaseUri();
    process.env.MONGO_URI = uri;

    await runCharter(statePath, directory, "changed-regression");

    connection = await connectMongo(uri);
    expect(await connection.db.collection("findings").countDocuments({ type: "STATE_DIVERGENCE" })).toBe(1);
    await closeMongo(connection);
  });
});
