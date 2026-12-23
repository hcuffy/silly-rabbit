import { mkdir, mkdtemp, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { discoverRunFiles, loadRunFileAtPath, loadRunFileByName, loadRunFileByReference, MAX_RUN_FILE_BYTES, RunFileError } from "../runFiles.js";

const SMOKE_SOURCE = "fileType: silly-rabbit/run/v1\nname: quick smoke\nmode: smoke\ntarget: https://staging.example.com\n";
const CHARTER_SOURCE =
  "fileType: silly-rabbit/run/v1\nname: locations\nmode: charter\ncharters:\n  - test the locations flow\n  - test the reports flow\n";
const TEST_FILE_SOURCE = "fileType: silly-rabbit/test/v1\nname: checkout\nsteps:\n  - navigate: /\n";

describe("run files on disk", () => {
  let directory: string;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), "silly-rabbit-run-files-"));
    await writeFile(join(directory, "smoke.rabbit.yaml"), SMOKE_SOURCE);
    await writeFile(join(directory, "locations.rabbit.yaml"), CHARTER_SOURCE);
    await writeFile(join(directory, "checkout.rabbit.yaml"), TEST_FILE_SOURCE);
    await writeFile(join(directory, "notes.txt"), "not a run file");
  });

  it("discovers only run files, sorted by name, skipping test files and non-yaml files", async () => {
    const discovered = await discoverRunFiles(directory);

    expect(discovered.map((entry) => entry.name)).toEqual(["locations", "smoke"]);
  });

  it("discovery of a missing directory is empty rather than an error", async () => {
    expect(await discoverRunFiles(join(directory, "missing"))).toEqual([]);
  });

  it("loads a run file by name into resolved requests", async () => {
    const loaded = await loadRunFileByName("locations", directory);

    expect(loaded.name).toBe("locations");
    expect(loaded.requests.map((request) => [request.mode, request.charter])).toEqual([
      ["charter", "test the locations flow"],
      ["charter", "test the reports flow"],
    ]);
  });

  it("resolves a bare reference by name and a path-like reference as a path", async () => {
    expect((await loadRunFileByReference("smoke", directory)).requests[0]?.mode).toBe("smoke");
    expect((await loadRunFileByReference("./smoke.rabbit.yaml", directory)).requests[0]?.mode).toBe("smoke");
    expect((await loadRunFileByReference(join(directory, "smoke.rabbit.yaml"), "/elsewhere")).requests[0]?.mode).toBe("smoke");
  });

  it.each(["../escape", "../smoke", "a/b", "/etc/passwd", "..", ".hidden", "name with space", "smoke.rabbit.yaml/../x", "a\\b", ""])(
    "rejects the unsafe name %j as an invalid run file name",
    async (name) => {
      const error = await loadRunFileByName(name, directory).catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(RunFileError);
      expect((error as RunFileError).message).toContain("invalid run file name");
    },
  );

  it("rejects a symlink that points outside the run file directory, but accepts one that stays inside", async () => {
    const outside = await mkdtemp(join(tmpdir(), "silly-rabbit-run-files-outside-"));
    await writeFile(join(outside, "secret.rabbit.yaml"), SMOKE_SOURCE);
    await symlink(join(outside, "secret.rabbit.yaml"), join(directory, "escape.rabbit.yaml"));
    await symlink(join(directory, "smoke.rabbit.yaml"), join(directory, "alias.rabbit.yaml"));

    await expect(loadRunFileByName("escape", directory)).rejects.toThrow(/resolves outside the run file directory/);
    expect((await loadRunFileByName("alias", directory)).requests[0]?.mode).toBe("smoke");
  });

  it("accepts a run file directory that is itself a symlink", async () => {
    const linkParent = await mkdtemp(join(tmpdir(), "silly-rabbit-run-files-link-"));
    await symlink(directory, join(linkParent, "configs"));

    expect((await loadRunFileByName("smoke", join(linkParent, "configs"))).requests[0]?.mode).toBe("smoke");
  });

  it("does not list symlinked run files during discovery", async () => {
    const outside = await mkdtemp(join(tmpdir(), "silly-rabbit-run-files-outside-"));
    await writeFile(join(outside, "secret.rabbit.yaml"), SMOKE_SOURCE);
    await symlink(join(outside, "secret.rabbit.yaml"), join(directory, "escape.rabbit.yaml"));

    expect((await discoverRunFiles(directory)).map((entry) => entry.name)).not.toContain("escape");
  });

  it("reports a missing file by path", async () => {
    await expect(loadRunFileByName("absent", directory)).rejects.toThrow(/run file not found/);
  });

  it("reports schema errors with file, line and column", async () => {
    await writeFile(join(directory, "broken.rabbit.yaml"), "fileType: silly-rabbit/run/v1\nname: broken\nmode: charter\n");

    const error = await loadRunFileByName("broken", directory).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(RunFileError);
    const runFileError = error as RunFileError;
    expect(runFileError.message).toMatch(/broken\.rabbit\.yaml:\d+:\d+: missing required field "charters" for mode charter/);
    expect(runFileError.formatErrors[0]).toMatchObject({ message: 'missing required field "charters" for mode charter' });
  });

  it("reports invalid YAML as a RunFileError, not a crash", async () => {
    await writeFile(join(directory, "bad.rabbit.yaml"), "mode: [smoke\n");

    await expect(loadRunFileByName("bad", directory)).rejects.toBeInstanceOf(RunFileError);
  });

  it("refuses an oversized run file before reading it", async () => {
    await writeFile(join(directory, "huge.rabbit.yaml"), `${SMOKE_SOURCE}# ${"x".repeat(MAX_RUN_FILE_BYTES)}\n`);

    await expect(loadRunFileByName("huge", directory)).rejects.toThrow(/larger than/);
  });

  it("refuses a directory named like a run file", async () => {
    await mkdir(join(directory, "folder.rabbit.yaml"));

    await expect(loadRunFileAtPath(join(directory, "folder.rabbit.yaml"))).rejects.toThrow(/not found/);
  });
});
