import { spawnSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { MongoMemoryServer } from "mongodb-memory-server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const driverDirectory = join(dirname(fileURLToPath(import.meta.url)), "../..");

let cloneDirectory: string;
let fixtureDriverDirectory: string;
let callerDirectory: string;
let exploreScript: string;

beforeAll(async () => {
  cloneDirectory = await realpath(await mkdtemp(join(tmpdir(), "rabbit-clone-")));
  fixtureDriverDirectory = join(cloneDirectory, "packages/driver");
  callerDirectory = join(cloneDirectory, "caller");
  await mkdir(fixtureDriverDirectory, { recursive: true });
  await mkdir(callerDirectory);
  await cp(join(driverDirectory, "src"), join(fixtureDriverDirectory, "src"), { recursive: true });
  await cp(join(driverDirectory, "package.json"), join(fixtureDriverDirectory, "package.json"));
  await symlink(join(driverDirectory, "node_modules"), join(fixtureDriverDirectory, "node_modules"));
  await writeFile(
    join(callerDirectory, "nightly.rabbit.yaml"),
    "fileType: silly-rabbit/run/v1\nname: nightly\nmode: agent\ncharters:\n  - test the locations flow\n",
  );
  const manifest = JSON.parse(await readFile(join(driverDirectory, "package.json"), "utf8")) as { scripts: { explore: string } };
  exploreScript = manifest.scripts.explore;
});

afterAll(async () => {
  await rm(cloneDirectory, { recursive: true, force: true });
});

function runExploreScript(flags: string): { status: number | null; output: string } {
  const environment: NodeJS.ProcessEnv = {
    ...process.env,
    PATH: `${join(driverDirectory, "node_modules/.bin")}${delimiter}${process.env.PATH}`,
    INIT_CWD: callerDirectory,
  };
  delete environment.MAX_LLM_CALLS;
  delete environment.MONGO_URI;
  delete environment.TARGET_BASE_URL;
  const result = spawnSync(`${exploreScript} ${flags}`, { cwd: fixtureDriverDirectory, env: environment, shell: true, encoding: "utf8" });
  return { status: result.status, output: `${result.stdout}${result.stderr}` };
}

describe("explore script in a clone", () => {
  it("reads the .env file at the repository root", async () => {
    await writeFile(join(cloneDirectory, ".env"), "MAX_LLM_CALLS=not-a-number\n");

    const { status, output } = runExploreScript("--config nightly");

    expect(status).not.toBe(0);
    expect(output).toContain("MAX_LLM_CALLS");
  });

  it("runs the bundled mock target when TARGET_BASE_URL is blank", async () => {
    const mongoServer = await MongoMemoryServer.create();
    try {
      await writeFile(join(cloneDirectory, ".env"), `TARGET_BASE_URL=\nMONGO_URI=${mongoServer.getUri()}\n`);

      const { status, output } = runExploreScript('--charter "test the locations flow" --run blank-target --no-video');

      expect(output).toContain('"newBaselines": 1');
      expect(status).toBe(0);
    } finally {
      await mongoServer.stop();
    }
  });

  it("resolves --config from the directory the command was run from", async () => {
    await writeFile(join(cloneDirectory, ".env"), "MAX_LLM_CALLS=3\n");

    expect(runExploreScript("--config nightly").output).toContain("agent mode is available through the dashboard");
  });

  it("resolves --validate from the directory the command was run from", async () => {
    await writeFile(join(cloneDirectory, ".env"), "MAX_LLM_CALLS=3\n");

    const { status, output } = runExploreScript("--validate ./nightly.rabbit.yaml");

    expect(status).toBe(0);
    expect(output).toContain('"name": "nightly"');
  });
});
