import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { resolveCliRunRequests } from "../cliRunRequests.js";

async function directoryWithRunFiles(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "silly-rabbit-cli-requests-"));
  await writeFile(
    join(directory, "smoke.rabbit.yaml"),
    "fileType: silly-rabbit/run/v1\nname: smoke\nmode: smoke\ntarget: https://staging.example.com\n",
  );
  await writeFile(
    join(directory, "both.rabbit.yaml"),
    "fileType: silly-rabbit/run/v1\nname: both\nmode: charter\n" +
      "charters: [test the locations flow, test the reports flow]\nbudget: { maxLlmCalls: 5 }\n",
  );
  return directory;
}

describe("resolveCliRunRequests", () => {
  it("legacy flags (--charter and --run only) resolve to a charter-mode request", async () => {
    const requests = await resolveCliRunRequests({ charter: "test the locations flow", run: "demo-1" }, ".");

    expect(requests).toEqual([
      {
        mode: "charter",
        charter: "test the locations flow",
        runId: "demo-1",
        profile: undefined,
        routes: { include: [], exclude: [] },
        budget: {},
        recordVideo: true,
      },
    ]);
  });

  it("--mode smoke needs only --run and generates its charter", async () => {
    const [request] = await resolveCliRunRequests({ mode: "smoke", run: "s-1" }, ".");

    expect(request).toMatchObject({ mode: "smoke", runId: "s-1", charter: "smoke check: s-1" });
  });

  it("rejects an unknown --mode", async () => {
    await expect(resolveCliRunRequests({ mode: "explore", run: "x", charter: "y" }, ".")).rejects.toThrow(
      /invalid --mode "explore": expected smoke or charter/,
    );
  });

  it("rejects agent mode on the CLI with a pointer to the dashboard and MCP server", async () => {
    await expect(resolveCliRunRequests({ mode: "agent", run: "x", charter: "y" }, ".")).rejects.toThrow(/not the CLI/);
  });

  it("rejects an agent run file on the CLI", async () => {
    const directory = await mkdtemp(join(tmpdir(), "silly-rabbit-cli-agent-"));
    await writeFile(
      join(directory, "agent.rabbit.yaml"),
      "fileType: silly-rabbit/run/v1\nname: agent\nmode: agent\ntarget: https://staging.example.com\ncharters: [open the list]\n",
    );
    await expect(resolveCliRunRequests({ config: "agent" }, directory)).rejects.toThrow(/not the CLI/);
  });

  it("charter mode without --charter, or any mode without --run, is a usage error mentioning --help", async () => {
    await expect(resolveCliRunRequests({ run: "x" }, ".")).rejects.toThrow(/--help/);
    await expect(resolveCliRunRequests({ charter: "x" }, ".")).rejects.toThrow(/--help/);
    await expect(resolveCliRunRequests({ mode: "smoke" }, ".")).rejects.toThrow(/--help/);
  });

  it("--config resolves a run file by bare name; a single request takes --run (or the file name) as its run id", async () => {
    const directory = await directoryWithRunFiles();

    const [defaulted] = await resolveCliRunRequests({ config: "smoke" }, directory);
    const [named] = await resolveCliRunRequests({ config: "smoke", run: "custom" }, directory);

    expect(defaulted).toMatchObject({ mode: "smoke", runId: "smoke", target: "https://staging.example.com" });
    expect(named?.runId).toBe("custom");
  });

  it("--config with several charters yields one request per charter with numbered run ids and the file's budget", async () => {
    const requests = await resolveCliRunRequests({ config: "both", run: "nightly" }, await directoryWithRunFiles());

    expect(requests.map((request) => [request.runId, request.charter, request.budget])).toEqual([
      ["nightly-1", "test the locations flow", { maxLlmCalls: 5 }],
      ["nightly-2", "test the reports flow", { maxLlmCalls: 5 }],
    ]);
  });

  it.each([{ charter: "x" }, { mode: "smoke" }, { profile: "p" }])("--config cannot be combined with %j", async (extraFlags) => {
    await expect(resolveCliRunRequests({ config: "smoke", ...extraFlags }, await directoryWithRunFiles())).rejects.toThrow(/cannot be combined/);
  });

  it("surfaces run file validation errors with their location", async () => {
    const directory = await directoryWithRunFiles();
    await writeFile(join(directory, "bad.rabbit.yaml"), "fileType: silly-rabbit/run/v1\nname: bad\nmode: nope\n");

    await expect(resolveCliRunRequests({ config: "bad" }, directory)).rejects.toThrow(/bad\.rabbit\.yaml:3:\d+/);
  });

  it("records video by default, and --no-video / --record-video override that", async () => {
    const [defaulted] = await resolveCliRunRequests({ mode: "smoke", run: "v-1" }, ".");
    const [disabled] = await resolveCliRunRequests({ mode: "smoke", run: "v-2", "no-video": true }, ".");
    const [enabled] = await resolveCliRunRequests({ mode: "smoke", run: "v-3", "record-video": true }, ".");

    expect([defaulted?.recordVideo, disabled?.recordVideo, enabled?.recordVideo]).toEqual([true, false, true]);
  });

  it("rejects --record-video together with --no-video", async () => {
    await expect(resolveCliRunRequests({ mode: "smoke", run: "v-4", "record-video": true, "no-video": true }, ".")).rejects.toThrow(
      /cannot be combined/,
    );
  });

  it("a run file's recordVideo: false is honored, and --record-video overrides it", async () => {
    const directory = await mkdtemp(join(tmpdir(), "silly-rabbit-cli-video-"));
    await writeFile(
      join(directory, "quiet.rabbit.yaml"),
      "fileType: silly-rabbit/run/v1\nname: quiet\nmode: smoke\ntarget: https://staging.example.com\nrecordVideo: false\n",
    );

    const [fromFile] = await resolveCliRunRequests({ config: "quiet" }, directory);
    const [overridden] = await resolveCliRunRequests({ config: "quiet", "record-video": true }, directory);

    expect([fromFile?.recordVideo, overridden?.recordVideo]).toEqual([false, true]);
  });
});
