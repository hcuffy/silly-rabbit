import { createLlmRuntime, type AnthropicVisionLike } from "@silly-rabbit/engine";
import { installMockTarget, type MockSeed } from "@silly-rabbit/driver";
import { DEFAULT_JUDGE_VIDEO_MAX_BYTES, type Run } from "@silly-rabbit/shared";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MongoMemoryServer } from "mongodb-memory-server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { closeMongo, connectMongo, type MongoConnection } from "../db/connection.js";
import { startRun, type OrchestratorDeps } from "../orchestrator.js";
import { AppMapRepo } from "../repos/appMapRepo.js";
import { BaselineRepo } from "../repos/baselineRepo.js";
import { FindingRepo } from "../repos/findingRepo.js";
import { RunRepo } from "../repos/runRepo.js";
import { buildRunJudgeVideoSource } from "../runJudgeVideo.js";
import { runVideoPath } from "../runVideoStore.js";
import { writeFile } from "node:fs/promises";

const MOCK_BASE_URL = "http://mock.local";
const CHARTER = "test the locations flow";
const OPENAI_KEY = "sk-openai-judge-video-secret";

function verdictResponse(confidence: number): Response {
  const verdict = { verdict: "REGRESSION", severity: "HIGH", reasoning: "button removed", confidence };
  return new Response(
    JSON.stringify({
      choices: [{ message: { content: null, tool_calls: [{ function: { name: "submit_verdict", arguments: JSON.stringify(verdict) } }] } }],
      usage: { prompt_tokens: 1000, completion_tokens: 100 },
    }),
    { status: 200 },
  );
}

const unusedAnthropic = (): AnthropicVisionLike => ({
  messages: {
    create: () => {
      throw new Error("anthropic must not be used");
    },
  },
});

async function waitForTerminal(runRepo: RunRepo, runId: string): Promise<Run> {
  for (let attempt = 0; attempt < 400; attempt++) {
    const run = await runRepo.get(runId);
    if (run && (run.status === "COMPLETED" || run.status === "FAILED")) {
      return run;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`run ${runId} did not finish`);
}

function requestBodies(fetchImplementation: ReturnType<typeof vi.fn>): Array<{ model: string; messages: Array<{ content: unknown }> }> {
  return fetchImplementation.mock.calls.map((call) => JSON.parse((call as [string, RequestInit])[1].body as string) as never);
}

const hasVideoBlock = (body: { messages: Array<{ content: unknown }> }) =>
  body.messages.some((message) => Array.isArray(message.content) && message.content.some((block: { type: string }) => block.type === "video_url"));

describe("orchestrator — judge sees the recorded video", { timeout: 60_000 }, () => {
  let mongod: MongoMemoryServer;
  let connection: MongoConnection;
  let baseDeps: OrchestratorDeps;
  let videoDirectory: string;

  const seed = (): MockSeed => ({ recordId: randomUUID(), timestamp: new Date().toISOString(), count: 7 });

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    connection = await connectMongo(mongod.getUri());
    videoDirectory = await mkdtemp(join(tmpdir(), "silly-rabbit-judge-videos-"));
    baseDeps = {
      runRepo: new RunRepo(connection.db),
      findingRepo: new FindingRepo(connection.db),
      baselineRepo: new BaselineRepo(connection.db),
      appMapRepo: new AppMapRepo(connection.db),
      reproSpecDirectory: await mkdtemp(join(tmpdir(), "silly-rabbit-judge-repro-")),
      screenshotDirectory: await mkdtemp(join(tmpdir(), "silly-rabbit-judge-screenshot-")),
      screenshotStorageCapBytes: 1_000_000_000,
      videoDirectory,
      judgeClientFactory: () => {
        throw new Error("legacy judge must not be used");
      },
      allowedDomains: ["mock.local"],
      productionUrlPatterns: [],
    };
  }, 30_000);

  afterAll(async () => {
    await closeMongo(connection);
    await mongod.stop();
    await rm(videoDirectory, { recursive: true, force: true });
  });

  beforeEach(async () => {
    const collections = await connection.db.collections();
    await Promise.all(collections.map((collection) => collection.deleteMany({})));
  });

  async function learnBaseline(): Promise<void> {
    const first = await startRun(
      { charter: CHARTER, targetBaseUrl: MOCK_BASE_URL },
      { ...baseDeps, installRoutes: (context) => installMockTarget(context, "baseline", seed()) },
    );
    await waitForTerminal(baseDeps.runRepo, first.id);
  }

  async function judgedRun(options: { fetchImplementation: typeof fetch; recordVideo: boolean; judgeVideoMaxBytes?: number }): Promise<Run> {
    await learnBaseline();
    const llmRuntime = createLlmRuntime({
      environment: { OPENAI_API_KEY: OPENAI_KEY },
      anthropicClientFactory: unusedAnthropic,
      fetchImplementation: options.fetchImplementation,
    });
    const started = await startRun(
      { charter: CHARTER, targetBaseUrl: MOCK_BASE_URL, routing: "openai", recordVideo: options.recordVideo },
      {
        ...baseDeps,
        llmRuntime,
        judgeVideoMaxBytes: options.judgeVideoMaxBytes,
        installRoutes: (context) => installMockTarget(context, "changed-regression", seed()),
      },
    );
    return waitForTerminal(baseDeps.runRepo, started.id);
  }

  it("sends the recording to the video-capable escalation model and records that the judge evaluated video", async () => {
    const fetchImplementation = vi.fn().mockResolvedValueOnce(verdictResponse(0.2)).mockResolvedValueOnce(verdictResponse(0.95));

    const run = await judgedRun({ fetchImplementation, recordVideo: true });

    expect(run.status).toBe("COMPLETED");
    const bodies = requestBodies(fetchImplementation);
    expect(bodies.map((body) => body.model)).toEqual(["gpt-5.1", "gpt-6.3-astra"]);
    expect(hasVideoBlock(bodies[0] as never)).toBe(false);
    expect(hasVideoBlock(bodies[1] as never)).toBe(true);
    expect(run.judgeEvidence).toMatchObject({ mode: "video", model: "gpt-6.3-astra" });
    expect(run.judgeEvidence?.videoBytes).toBeGreaterThan(0);
    expect(JSON.stringify(run)).not.toContain(OPENAI_KEY);
  });

  it("falls back to stills with reason no_video when the run was not recorded", async () => {
    const fetchImplementation = vi.fn().mockResolvedValueOnce(verdictResponse(0.2)).mockResolvedValueOnce(verdictResponse(0.95));

    const run = await judgedRun({ fetchImplementation, recordVideo: false });

    expect(requestBodies(fetchImplementation).some((body) => hasVideoBlock(body))).toBe(false);
    expect(run.judgeEvidence).toMatchObject({ mode: "stills", fallbackReason: "no_video" });
  });

  it("falls back to stills with reason video_over_cap when the recording exceeds the configured cap, without sending it", async () => {
    const fetchImplementation = vi.fn().mockResolvedValueOnce(verdictResponse(0.2)).mockResolvedValueOnce(verdictResponse(0.95));

    const run = await judgedRun({ fetchImplementation, recordVideo: true, judgeVideoMaxBytes: 1 });

    expect(requestBodies(fetchImplementation).some((body) => hasVideoBlock(body))).toBe(false);
    expect(run.status).toBe("COMPLETED");
    expect(run.judgeEvidence).toMatchObject({ mode: "stills", fallbackReason: "video_over_cap" });
  });

  it("records model_without_video_support, and never reads the recording, when the routed judge cannot take video", async () => {
    const fetchImplementation = vi.fn().mockResolvedValue(verdictResponse(0.95));

    const run = await judgedRun({ fetchImplementation, recordVideo: true });
    expect(run.judgeEvidence?.mode).toBe("stills");
    expect(run.judgeEvidence?.fallbackReason).toBe("model_without_video_support");
    expect(requestBodies(fetchImplementation)).toHaveLength(1);
  });

  it("retries without video and says so when the provider rejects the video payload", async () => {
    const rejection = new Response(JSON.stringify({ error: { message: "video input unsupported" } }), { status: 400 });
    const fetchImplementation = vi
      .fn()
      .mockResolvedValueOnce(verdictResponse(0.2))
      .mockResolvedValueOnce(rejection)
      .mockResolvedValueOnce(verdictResponse(0.9));

    const run = await judgedRun({ fetchImplementation, recordVideo: true });

    expect(run.status).toBe("COMPLETED");
    expect(run.judgeEvidence).toMatchObject({ mode: "stills", fallbackReason: "provider_rejected_video" });
    const bodies = requestBodies(fetchImplementation);
    expect(bodies).toHaveLength(3);
    expect(hasVideoBlock(bodies[1] as never)).toBe(true);
    expect(hasVideoBlock(bodies[2] as never)).toBe(false);
  });
});

describe("buildRunJudgeVideoSource", () => {
  let mongod: MongoMemoryServer;
  let connection: MongoConnection;
  let runRepo: RunRepo;
  let directory: string;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    connection = await connectMongo(mongod.getUri());
    runRepo = new RunRepo(connection.db);
    directory = await mkdtemp(join(tmpdir(), "silly-rabbit-judge-source-"));
  }, 30_000);

  afterAll(async () => {
    await closeMongo(connection);
    await mongod.stop();
    await rm(directory, { recursive: true, force: true });
  });

  async function storeRun(hasVideo: boolean): Promise<Run> {
    const run: Run = {
      id: randomUUID(),
      charter: "c",
      mode: "charter",
      targetBaseUrl: MOCK_BASE_URL,
      status: "RUNNING",
      startedAt: new Date(),
      stepsUsed: 0,
      llmCallsUsed: 0,
      costUsd: 0,
      ...(hasVideo ? { hasVideo: true } : {}),
    };
    await runRepo.create(run);
    return run;
  }

  it("is unavailable without a video directory", () => {
    expect(buildRunJudgeVideoSource({ id: "x" }, { runRepo })).toEqual({ kind: "unavailable", reason: "no_video" });
  });

  it("is unavailable when the run has no recording, even if a file by that name exists", async () => {
    const run = await storeRun(false);
    await writeFile(runVideoPath(directory, run.id), "bytes");
    const source = buildRunJudgeVideoSource(run, { runRepo, videoDirectory: directory });
    expect(typeof source).toBe("function");
    await expect((source as () => Promise<unknown>)()).resolves.toEqual({ kind: "unavailable", reason: "no_video" });
  });

  it("loads the confined recording lazily, as base64 webm", async () => {
    const run = await storeRun(true);
    await writeFile(runVideoPath(directory, run.id), Buffer.from([1, 2, 3]));
    const source = buildRunJudgeVideoSource(run, { runRepo, videoDirectory: directory }) as () => Promise<unknown>;
    await expect(source()).resolves.toEqual({ kind: "available", video: { mediaType: "video/webm", base64Data: "AQID", sizeBytes: 3 } });
  });

  it("applies the default 20 MiB cap and the configured cap", async () => {
    expect(DEFAULT_JUDGE_VIDEO_MAX_BYTES).toBe(20 * 1024 * 1024);
    const run = await storeRun(true);
    await writeFile(runVideoPath(directory, run.id), Buffer.alloc(100));
    const capped = buildRunJudgeVideoSource(run, { runRepo, videoDirectory: directory, judgeVideoMaxBytes: 99 }) as () => Promise<unknown>;
    await expect(capped()).resolves.toEqual({ kind: "unavailable", reason: "video_over_cap" });
    const exact = buildRunJudgeVideoSource(run, { runRepo, videoDirectory: directory, judgeVideoMaxBytes: 100 }) as () => Promise<{ kind: string }>;
    expect((await exact()).kind).toBe("available");
  });

  it("reports no_video when the recorded file is missing", async () => {
    const run = await storeRun(true);
    const source = buildRunJudgeVideoSource(run, { runRepo, videoDirectory: directory }) as () => Promise<unknown>;
    await expect(source()).resolves.toEqual({ kind: "unavailable", reason: "no_video" });
  });
});
