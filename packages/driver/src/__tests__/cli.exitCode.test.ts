import { randomUUID } from "node:crypto";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MongoMemoryServer } from "mongodb-memory-server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { main } from "../cli.js";

const BROKEN_ROUTE = "/fleet/auth/platform/locations/missing";

describe("cli main() exit code", () => {
  let mongod: MongoMemoryServer;
  let databaseCount = 0;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    process.env.MONGO_URI = mongod.getUri();
  });

  afterAll(async () => {
    delete process.env.MONGO_URI;
    await mongod.stop();
  });

  beforeEach(() => {
    process.exitCode = undefined;
    vi.spyOn(console, "log").mockImplementation(() => undefined);
  });

  afterEach(() => {
    process.exitCode = undefined;
    vi.restoreAllMocks();
  });

  async function smokeRun(include: string[]) {
    const directory = await mkdtemp(join(tmpdir(), "silly-rabbit-cli-exit-"));
    const runFile = join(directory, "quick.rabbit.yaml");
    await writeFile(runFile, `fileType: silly-rabbit/run/v1\nname: quick\nmode: smoke\nroutes:\n  include: ${JSON.stringify(include)}\n`);
    const storage = ["--state", join(directory, "driver-state.json"), "--out", directory];
    const uri = new URL(mongod.getUri());
    uri.pathname = `/exit-code-${++databaseCount}`;
    return async (...flags: string[]): Promise<typeof process.exitCode> => {
      process.env.MONGO_URI = uri.href;
      process.exitCode = undefined;
      await main(["--config", runFile, "--run", randomUUID(), "--no-video", ...storage, ...flags]);
      return process.exitCode ?? 0;
    };
  }

  it("exits 0 when a run finds nothing", async () => {
    const run = await smokeRun([]);

    expect(await run()).toBe(0);
  });

  it("exits 1 when a run has findings, including ones already known from an earlier run", async () => {
    const run = await smokeRun([BROKEN_ROUTE]);

    expect(await run()).toBe(1);
    expect(await run()).toBe(1);
  });

  it("--fail-on new fails on a first sighting and passes once the finding is known", async () => {
    const run = await smokeRun([BROKEN_ROUTE]);

    expect(await run("--fail-on", "new")).toBe(1);
    expect(await run("--fail-on", "new")).toBe(0);
  });

  it("--fail-on never exits 0 despite findings", async () => {
    const run = await smokeRun([BROKEN_ROUTE]);

    expect(await run("--fail-on", "never")).toBe(0);
  });

  it("rejects an unknown --fail-on value before running", async () => {
    await expect(main(["--mode", "smoke", "--run", "r", "--fail-on", "sometimes"])).rejects.toThrow(/invalid --fail-on/);
  });
});
