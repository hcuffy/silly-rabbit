import { randomUUID } from "node:crypto";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MongoMemoryServer } from "mongodb-memory-server";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { main } from "../cli.js";
import { closeMongo, connectMongo, type RunStoreConnection } from "../runStore.js";

interface Summary {
  runId: string;
  mode: string;
  newBaselines: number;
  findings: unknown[];
}

describe("cli main() — run mode and *.rabbit.yaml run files", () => {
  let mongod: MongoMemoryServer;
  let connection: RunStoreConnection;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    connection = await connectMongo(mongod.getUri());
    process.env.MONGO_URI = mongod.getUri();
  });

  afterAll(async () => {
    delete process.env.MONGO_URI;
    await closeMongo(connection);
    await mongod.stop();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  async function storagePaths(): Promise<string[]> {
    const stateDirectory = await mkdtemp(join(tmpdir(), "silly-rabbit-cli-mode-state-"));
    const outputDirectory = await mkdtemp(join(tmpdir(), "silly-rabbit-cli-mode-out-"));
    return ["--state", join(stateDirectory, "driver-state.json"), "--out", outputDirectory];
  }

  async function lastRunDocument() {
    return connection.db.collection("runs").find().sort({ startedAt: -1 }).limit(1).next();
  }

  it("--mode smoke persists a smoke Run, needs no --charter, and learns no baseline", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const runId = randomUUID();

    await main(["--mode", "smoke", "--run", runId, ...(await storagePaths())]);

    const summary = JSON.parse(logSpy.mock.calls[0]?.[0] as string) as Summary;
    expect(summary).toMatchObject({ runId, mode: "smoke", newBaselines: 0 });
    const document = await lastRunDocument();
    expect(document).toMatchObject({ mode: "smoke", status: "COMPLETED", stepsUsed: 1, llmCallsUsed: 0, charter: `smoke check: ${runId}` });
  });

  it("without --mode a run is a charter run, exactly as before the flag existed", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);

    await main(["--charter", "test the locations flow", "--run", randomUUID(), ...(await storagePaths())]);

    expect((JSON.parse(logSpy.mock.calls[0]?.[0] as string) as Summary).mode).toBe("charter");
    expect(await lastRunDocument()).toMatchObject({ mode: "charter", status: "COMPLETED" });
  });

  it("an invalid --mode fails before any run document is written", async () => {
    const before = await connection.db.collection("runs").countDocuments();

    await expect(main(["--mode", "explore", "--charter", "x", "--run", "r", ...(await storagePaths())])).rejects.toThrow(/invalid --mode/);

    expect(await connection.db.collection("runs").countDocuments()).toBe(before);
  });

  it("--config runs every charter in a *.rabbit.yaml file as its own persisted charter run", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const directory = await mkdtemp(join(tmpdir(), "silly-rabbit-cli-config-"));
    await writeFile(
      join(directory, "locations.rabbit.yaml"),
      "fileType: silly-rabbit/run/v1\nname: locations\nmode: charter\ncharters:\n  - test the locations flow\n  - test the locations flow again\n",
    );
    const before = await connection.db.collection("runs").countDocuments();

    await main(["--config", join(directory, "locations.rabbit.yaml"), "--run", "from-file", ...(await storagePaths())]);

    const summaries = logSpy.mock.calls.map((call) => JSON.parse(call[0] as string) as Summary);
    expect(summaries.map((summary) => [summary.runId, summary.mode])).toEqual([
      ["from-file-1", "charter"],
      ["from-file-2", "charter"],
    ]);
    expect(await connection.db.collection("runs").countDocuments()).toBe(before + 2);
  });

  it("--config with a smoke file runs a smoke Run whose routes.include widens the visit", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const directory = await mkdtemp(join(tmpdir(), "silly-rabbit-cli-config-smoke-"));
    await writeFile(
      join(directory, "quick.rabbit.yaml"),
      "fileType: silly-rabbit/run/v1\nname: quick\nmode: smoke\nroutes:\n  include: [/fleet/auth/platform/locations]\nbudget: { maxLlmCalls: 3 }\n",
    );

    await main(["--config", join(directory, "quick.rabbit.yaml"), ...(await storagePaths())]);

    expect(await lastRunDocument()).toMatchObject({ mode: "smoke", status: "COMPLETED", stepsUsed: 2 });
  });

  it("an invalid run file is reported with file:line:column and writes no run document", async () => {
    const directory = await mkdtemp(join(tmpdir(), "silly-rabbit-cli-config-bad-"));
    await writeFile(join(directory, "bad.rabbit.yaml"), "fileType: silly-rabbit/run/v1\nname: bad\nmode: charter\nunknownKey: 1\n");
    const before = await connection.db.collection("runs").countDocuments();

    await expect(main(["--config", join(directory, "bad.rabbit.yaml"), ...(await storagePaths())])).rejects.toThrow(
      /bad\.rabbit\.yaml:4:1: unknown key "unknownKey"/,
    );

    expect(await connection.db.collection("runs").countDocuments()).toBe(before);
  });

  it("a run file target outside the domain allowlist is refused before any run document is written", async () => {
    const directory = await mkdtemp(join(tmpdir(), "silly-rabbit-cli-config-domain-"));
    await writeFile(join(directory, "stray.rabbit.yaml"), "fileType: silly-rabbit/run/v1\nname: stray\nmode: smoke\ntarget: https://stray.invalid\n");
    const before = await connection.db.collection("runs").countDocuments();

    await expect(main(["--config", join(directory, "stray.rabbit.yaml"), ...(await storagePaths())])).rejects.toThrow(/not on the domain allowlist/);

    expect(await connection.db.collection("runs").countDocuments()).toBe(before);
  });

  it("--config combined with --charter is rejected", async () => {
    await expect(main(["--config", "whatever", "--charter", "x"])).rejects.toThrow(/cannot be combined/);
  });

  it("--help documents --mode and --config", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);

    await main(["--help"]);

    const helpText = logSpy.mock.calls[0]?.[0] as string;
    expect(helpText).toContain("--mode <name>");
    expect(helpText).toContain("--config <ref>");
  });
});
