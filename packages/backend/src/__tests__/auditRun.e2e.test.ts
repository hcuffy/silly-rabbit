import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { AnthropicLike } from "@silly-rabbit/engine";
import { DEFAULT_AUDIT_CONFIG, type AuditConfig, type Finding, type PerformanceSummary, type Run } from "@silly-rabbit/shared";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance, InjectOptions, LightMyRequestResponse } from "fastify";
import { MongoMemoryServer } from "mongodb-memory-server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp, type AppDeps } from "../app.js";
import { closeMongo, connectMongo, type MongoConnection } from "../db/connection.js";
import { registerMcpTools, type McpToolDeps } from "../mcpTools.js";
import { AppMapRepo } from "../repos/appMapRepo.js";
import { BaselineRepo } from "../repos/baselineRepo.js";
import { FeatureDocumentRepo } from "../repos/featureDocumentRepo.js";
import { FindingRepo } from "../repos/findingRepo.js";
import { LearningRepo } from "../repos/learningRepo.js";
import { RunRepo } from "../repos/runRepo.js";
import { SessionRecordingRepo } from "../repos/sessionRecordingRepo.js";
import { SessionReplayRunRepo } from "../repos/sessionReplayRunRepo.js";
import { TestRunRepo } from "../repos/testRunRepo.js";
import { SECRET_COOKIE_VALUE, SECRET_QUERY_VALUE, startAuditTargetFixture, type AuditTargetFixture } from "./auditTargetFixture.js";

const STRICT_AUDIT: AuditConfig = {
  ...DEFAULT_AUDIT_CONFIG,
  slowRequestMs: 300,
  maxAssetBytes: 100_000,
  slowTtfbMs: 50,
  poorLcpMs: 1,
  poorCls: 0.001,
};

const throwingJudge = (): AnthropicLike => ({
  messages: {
    create: () => {
      throw new Error("audits must never call the judge");
    },
  },
});

function parseText(result: unknown): Record<string, unknown> {
  const block = (result as { content: Array<{ text?: string }> }).content[0];
  return JSON.parse(block?.text ?? "{}") as Record<string, unknown>;
}

async function waitForRun(runRepo: RunRepo, runId: string): Promise<Run> {
  for (let attempt = 0; attempt < 400; attempt++) {
    const run = await runRepo.get(runId);
    if (run && (run.status === "COMPLETED" || run.status === "FAILED")) {
      return run;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`run ${runId} did not finish in time`);
}

describe("passive security and performance audit — persisted and returned through HTTP and MCP", () => {
  let mongod: MongoMemoryServer;
  let connection: MongoConnection;
  let target: AuditTargetFixture;
  let app: FastifyInstance;
  let client: Client;
  let sessionCookie: string;
  let deps: AppDeps;

  function injectAuthed(options: InjectOptions): Promise<LightMyRequestResponse> {
    return app.inject({ ...options, headers: { ...options.headers, cookie: sessionCookie } });
  }

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    connection = await connectMongo(mongod.getUri());
    target = await startAuditTargetFixture();
    deps = {
      runRepo: new RunRepo(connection.db),
      findingRepo: new FindingRepo(connection.db),
      baselineRepo: new BaselineRepo(connection.db),
      appMapRepo: new AppMapRepo(connection.db),
      testRunRepo: new TestRunRepo(connection.db),
      learningRepo: new LearningRepo(connection.db),
      featureDocumentRepo: new FeatureDocumentRepo(connection.db),
      sessionRecordingRepo: new SessionRecordingRepo(connection.db),
      sessionReplayRunRepo: new SessionReplayRunRepo(connection.db),
      reproSpecDirectory: await mkdtemp(join(tmpdir(), "silly-rabbit-audit-repro-")),
      screenshotDirectory: await mkdtemp(join(tmpdir(), "silly-rabbit-audit-screenshot-")),
      screenshotStorageCapBytes: 1_000_000_000,
      judgeClientFactory: throwingJudge,
      allowedDomains: [target.host],
      productionUrlPatterns: [],
      corsOrigins: ["http://localhost:5173"],
      dashboardPassword: "test-password",
      sessionSecret: "test-session-secret",
      cookieSecure: false,
      cookieSameSite: "lax",
      audit: STRICT_AUDIT,
    };
    app = buildApp(deps);
    const login = await app.inject({ method: "POST", url: "/auth/login", payload: { password: deps.dashboardPassword } });
    sessionCookie = login.cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join("; ");

    const mcpDeps: McpToolDeps = { ...deps };
    const server = new McpServer({ name: "test", version: "0.0.0" });
    registerMcpTools(server, mcpDeps);
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    client = new Client({ name: "test-client", version: "0.0.0" });
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  }, 60_000);

  afterAll(async () => {
    await client.close();
    await app.close();
    await target.close();
    await closeMongo(connection);
    await mongod.stop();
  });

  it("persists SECURITY and PERFORMANCE findings and a compact performanceSummary on the run, with no secret leakage", async () => {
    const started = await injectAuthed({ method: "POST", url: "/runs", payload: { mode: "smoke", targetBaseUrl: target.baseUrl } });
    expect(started.statusCode).toBe(202);
    const { runId } = started.json<{ runId: string }>();
    await waitForRun(deps.runRepo, runId);

    const runResponse = await injectAuthed({ method: "GET", url: `/runs/${runId}` });
    const run = runResponse.json<Run & { performanceSummary?: PerformanceSummary }>();
    expect(run.status).toBe("COMPLETED");
    expect(run.llmCallsUsed).toBe(0);
    expect(run.performanceSummary).toMatchObject({ pagesMeasured: 1, slowRequestCount: 1, oversizedAssetCount: 1 });
    expect(run.performanceSummary?.worstTtfbMs).toBeGreaterThan(50);

    const findings = (await injectAuthed({ method: "GET", url: `/runs/${runId}/findings` })).json<Finding[]>();
    const securityRules = findings.filter((finding) => finding.type === "SECURITY").map((finding) => finding.audit?.rule);
    const performanceRules = findings.filter((finding) => finding.type === "PERFORMANCE").map((finding) => finding.audit?.rule);
    expect(securityRules).toEqual(
      expect.arrayContaining(["csp-missing", "x-powered-by-disclosure", "cookie-missing-httponly", "sensitive-query-param"]),
    );
    expect(performanceRules).toEqual(expect.arrayContaining(["slow-request", "oversized-asset", "slow-ttfb"]));

    const everythingPersisted = JSON.stringify({ run, findings });
    expect(everythingPersisted).not.toContain(SECRET_COOKIE_VALUE);
    expect(everythingPersisted).not.toContain(SECRET_QUERY_VALUE);
  }, 60_000);

  it("returns the same findings and performanceSummary through the MCP get_charter_run tool", async () => {
    const triggered = parseText(await client.callTool({ name: "trigger_charter_run", arguments: { mode: "smoke", targetBaseUrl: target.baseUrl } }));
    const runId = triggered.runId as string;
    await waitForRun(deps.runRepo, runId);

    const result = parseText(await client.callTool({ name: "get_charter_run", arguments: { runId } }));
    const findings = result.findings as Finding[];

    expect(result.status).toBe("COMPLETED");
    expect(result.performanceSummary).toMatchObject({ pagesMeasured: 1, slowRequestCount: 1, oversizedAssetCount: 1 });
    expect(findings.some((finding) => finding.type === "SECURITY" && finding.audit?.rule === "csp-missing")).toBe(true);
    expect(findings.some((finding) => finding.type === "PERFORMANCE" && finding.audit?.rule === "oversized-asset")).toBe(true);
    expect(JSON.stringify(result)).not.toContain(SECRET_COOKIE_VALUE);
    expect(JSON.stringify(result)).not.toContain(SECRET_QUERY_VALUE);
  }, 60_000);

  it("keeps one finding per signature across repeated runs, marking recurrences RECURRING", async () => {
    const findingsCollection = connection.db.collection("findings");
    const startRun = async (): Promise<string> => {
      const started = await injectAuthed({ method: "POST", url: "/runs", payload: { mode: "smoke", targetBaseUrl: target.baseUrl } });
      const { runId } = started.json<{ runId: string }>();
      await waitForRun(deps.runRepo, runId);
      return runId;
    };
    await startRun();
    const securityBefore = await findingsCollection.countDocuments({ type: "SECURITY" });
    const performanceBefore = await findingsCollection.countDocuments({ type: "PERFORMANCE" });

    const runId = await startRun();

    expect(await findingsCollection.countDocuments({ type: "SECURITY" })).toBe(securityBefore);
    expect(await findingsCollection.countDocuments({ type: "PERFORMANCE" })).toBe(performanceBefore);
    const audit = (await deps.findingRepo.listByRun(runId)).filter((finding) => finding.type === "SECURITY" || finding.type === "PERFORMANCE");
    expect(audit.length).toBeGreaterThan(0);
    expect(audit.every((finding) => finding.status === "RECURRING")).toBe(true);
  }, 60_000);

  it("does not resolve prior security findings when the security auditor is switched off", async () => {
    const securityDocuments = connection.db.collection("findings").find({ type: "SECURITY", status: { $in: ["NEW", "RECURRING"] } });
    const before = await securityDocuments.toArray();
    expect(before.length).toBeGreaterThan(0);

    const quietApp = buildApp({ ...deps, audit: { ...STRICT_AUDIT, securityEnabled: false } });
    const login = await quietApp.inject({ method: "POST", url: "/auth/login", payload: { password: deps.dashboardPassword } });
    const cookie = login.cookies.map((entry) => `${entry.name}=${entry.value}`).join("; ");
    const started = await quietApp.inject({
      method: "POST",
      url: "/runs",
      headers: { cookie },
      payload: { mode: "smoke", targetBaseUrl: target.baseUrl },
    });
    await waitForRun(deps.runRepo, started.json<{ runId: string }>().runId);
    await quietApp.close();

    const after = await connection.db.collection("findings").find({ type: "SECURITY" }).toArray();
    expect(after.filter((document) => document.status === "RESOLVED")).toEqual([]);
    expect(after).toHaveLength(before.length);
  }, 60_000);

  it("stores a sensitive-query-redacted URL on the run step", async () => {
    const started = await injectAuthed({ method: "POST", url: "/runs", payload: { mode: "smoke", targetBaseUrl: target.baseUrl } });
    const { runId } = started.json<{ runId: string }>();
    const run = await waitForRun(deps.runRepo, runId);

    expect(run.steps?.[0]?.url).toBeDefined();
    expect(JSON.stringify(run.steps)).not.toContain(SECRET_QUERY_VALUE);
  }, 60_000);
});
