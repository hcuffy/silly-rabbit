import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { main } from "../cli.js";

const HEADER = "fileType: silly-rabbit/run/v1\nname: nightly\n";

describe("cli --validate", () => {
  let directory: string;
  let printed: string[];
  let reported: string[];

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), "silly-rabbit-validate-"));
    printed = [];
    reported = [];
    vi.spyOn(console, "log").mockImplementation((line: string) => void printed.push(line));
    vi.spyOn(console, "error").mockImplementation((line: string) => void reported.push(line));
    vi.stubEnv("MONGO_URI", "mongodb://unreachable.invalid:1/never");
    vi.stubEnv("MAX_LLM_CALLS", "not a number");
    process.exitCode = undefined;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    process.exitCode = undefined;
  });

  async function runFile(body: string): Promise<string> {
    const file = join(directory, "nightly.rabbit.yaml");
    await writeFile(file, body);
    return file;
  }

  it("prints the normalized settings of a valid file without a database or provider", async () => {
    const file = await runFile(`${HEADER}mode: smoke\nbudget:\n  maxSteps: 3\nroutes:\n  exclude: [/admin/**]\n`);

    await main(["--validate", file]);

    expect(process.exitCode).toBe(0);
    expect(reported).toEqual([]);
    expect(JSON.parse(printed[0] ?? "")).toMatchObject({
      valid: true,
      name: "nightly",
      runs: [{ mode: "smoke", budget: { maxSteps: 3 }, routes: { include: [], exclude: ["/admin/**"] }, recordVideo: true }],
    });
  });

  it("lists one run per charter and redacts credentials carried in URLs", async () => {
    const target = "https://user:hunter2@app.example.com/?token=validate-secret&page=2";
    const file = await runFile(`${HEADER}mode: charter\ntarget: "${target}"\ncharters:\n  - open ${target}\n  - test the form\n`);

    await main(["--validate", file]);

    const output = printed.join("\n");
    expect(JSON.parse(output)).toMatchObject({ runs: [{}, {}] });
    expect(output).toContain("page=2");
    expect(output).not.toContain("hunter2");
    expect(output).not.toContain("validate-secret");
  });

  it("reports every validation error with its position and exits nonzero", async () => {
    const file = await runFile(`${HEADER}mode: charter\nretries: 3\n`);

    await main(["--validate", file]);

    expect(process.exitCode).toBe(1);
    expect(printed).toEqual([]);
    expect(reported.join("\n")).toContain(`${file}:4:1: unknown key "retries"`);
    expect(reported.join("\n")).toContain('missing required field "charters"');
  });

  it("exits nonzero for a file that does not exist", async () => {
    await main(["--validate", join(directory, "absent.rabbit.yaml")]);

    expect(process.exitCode).toBe(1);
    expect(reported.join("\n")).toContain("run file not found");
  });

  it("refuses to be combined with options that would start a run", async () => {
    const file = await runFile(`${HEADER}mode: smoke\n`);

    await main(["--validate", file, "--run", "x"]);

    expect(process.exitCode).toBe(1);
    expect(reported.join("\n")).toContain("cannot be combined with --run");
  });
});
