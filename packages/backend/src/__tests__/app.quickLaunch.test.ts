import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { AnthropicLike } from "@silly-rabbit/engine";
import { DEFAULT_AUDIT_CONFIG, type AuditConfig, type AuthProfileList, type Finding, type Run } from "@silly-rabbit/shared";
import { mkdir, mkdtemp, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance, InjectOptions, LightMyRequestResponse } from "fastify";
import { MongoMemoryServer } from "mongodb-memory-server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp, type AppDeps } from "../app.js";
import { closeMongo, connectMongo, type MongoConnection } from "../db/connection.js";
import { registerMcpReportTools } from "../mcpReportTools.js";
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

const PROFILE_COOKIE_SECRET = "auth-profile-cookie-secret-777";

const throwingJudge = (): AnthropicLike => ({
  messages: {
    create: () => {
      throw new Error("quick launch smoke runs must never call the judge");
    },
  },
});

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

describe("quick launch — pillars, auth profiles and downloadable audit reports", () => {
  let mongod: MongoMemoryServer;
  let connection: MongoConnection;
  let target: AuditTargetFixture;
  let app: FastifyInstance;
  let client: Client;
  let sessionCookie: string;
  let deps: AppDeps;
  let storageStateDirectory: string;

  function injectAuthed(options: InjectOptions): Promise<LightMyRequestResponse> {
    return app.inject({ ...options, headers: { ...options.headers, cookie: sessionCookie } });
  }

  async function launch(payload: Record<string, unknown>): Promise<LightMyRequestResponse> {
    return injectAuthed({ method: "POST", url: "/runs", payload: { mode: "smoke", targetBaseUrl: target.baseUrl, ...payload } });
  }

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    connection = await connectMongo(mongod.getUri());
    target = await startAuditTargetFixture();
    storageStateDirectory = await mkdtemp(join(tmpdir(), "silly-rabbit-quick-launch-states-"));
    await writeFile(
      join(storageStateDirectory, "work-login.json"),
      JSON.stringify({ cookies: [{ name: "sid", value: PROFILE_COOKIE_SECRET, domain: target.host.split(":")[0], path: "/" }], origins: [] }),
    );
    await writeFile(join(storageStateDirectory, "broken.json"), "{ not json");
    const outside = await mkdtemp(join(tmpdir(), "silly-rabbit-quick-launch-outside-"));
    await writeFile(join(outside, "stolen.json"), JSON.stringify({ cookies: [], origins: [] }));
    await symlink(join(outside, "stolen.json"), join(storageStateDirectory, "linked.json"));
    await mkdir(join(storageStateDirectory, "folder.json"));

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
      reproSpecDirectory: await mkdtemp(join(tmpdir(), "silly-rabbit-quick-launch-repro-")),
      screenshotDirectory: await mkdtemp(join(tmpdir(), "silly-rabbit-quick-launch-screenshot-")),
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
      storageStateDirectory,
    };
    app = buildApp(deps);
    const login = await app.inject({ method: "POST", url: "/auth/login", payload: { password: deps.dashboardPassword } });
    sessionCookie = login.cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join("; ");

    const server = new McpServer({ name: "test", version: "0.0.0" });
    registerMcpReportTools(server, deps);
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

  it("requires a session for the new routes", async () => {
    expect((await app.inject({ method: "GET", url: "/auth-profiles" })).statusCode).toBe(401);
    expect((await app.inject({ method: "GET", url: "/runs/anything/report" })).statusCode).toBe(401);
    expect((await app.inject({ method: "GET", url: "/runs/anything/report?format=html" })).statusCode).toBe(401);
  });

  it("lists auth profile names only, hiding broken-looking entries, symlinks and file contents", async () => {
    const response = await injectAuthed({ method: "GET", url: "/auth-profiles" });
    expect(response.statusCode).toBe(200);
    expect(response.json<AuthProfileList>()).toEqual({ names: ["broken", "work-login"] });
    expect(response.body).not.toContain(PROFILE_COOKIE_SECRET);
  });

  it("rejects bad pillars, path traversal, symlinks, unknown and corrupt auth profiles and disallowed targets before starting a run", async () => {
    expect((await launch({ pillars: [] })).statusCode).toBe(400);
    expect((await launch({ pillars: ["seo"] })).statusCode).toBe(400);
    for (const authProfile of ["../stolen", "..%2fstolen", "a/b", ".."]) {
      expect((await launch({ authProfile })).statusCode).toBe(400);
    }
    const symlinked = await launch({ authProfile: "linked" });
    expect(symlinked.statusCode).toBe(400);
    expect(symlinked.json<{ error: string }>().error).toContain("regular file");
    expect((await launch({ authProfile: "folder" })).statusCode).toBe(400);
    expect((await launch({ authProfile: "missing" })).json<{ error: string }>().error).toContain("not found");
    const corrupt = await launch({ authProfile: "broken" });
    expect(corrupt.statusCode).toBe(400);
    expect(corrupt.json<{ error: string }>().error).toContain("valid browser storage state");

    const disallowed = await launch({ targetBaseUrl: "https://not-allowed.example.org" });
    expect(disallowed.statusCode).toBe(400);
    expect(disallowed.json<{ error: string }>().error).toContain("not-allowed.example.org");
    expect(await deps.runRepo.list({ limit: 100, offset: 0 })).toMatchObject({ total: 0 });
  });

  it("runs a real audit with the security pillar only, then downloads redacted markdown and json reports", async () => {
    const started = await launch({ pillars: ["security"], authProfile: "work-login", recordVideo: false });
    expect(started.statusCode).toBe(202);
    const { runId } = started.json<{ runId: string }>();
    const run = await waitForRun(deps.runRepo, runId);
    expect(run).toMatchObject({ status: "COMPLETED", pillars: ["security"], authProfile: "work-login" });
    expect(run.performanceSummary).toBeUndefined();

    const findings = (await injectAuthed({ method: "GET", url: `/runs/${runId}/findings` })).json<Finding[]>();
    expect(findings.some((finding) => finding.type === "SECURITY")).toBe(true);
    expect(findings.some((finding) => finding.type === "PERFORMANCE")).toBe(false);

    const markdown = await injectAuthed({ method: "GET", url: `/runs/${runId}/report?format=markdown` });
    expect(markdown.statusCode).toBe(200);
    expect(markdown.headers["content-type"]).toBe("text/markdown; charset=utf-8");
    expect(markdown.headers["content-disposition"]).toBe(`attachment; filename="silly-rabbit-run-${runId}.md"`);
    expect(markdown.headers["x-content-type-options"]).toBe("nosniff");
    expect(markdown.body).toContain("# Silly Rabbit audit report");
    expect(markdown.body).toContain("### Security");
    expect(markdown.body).toContain("`work-login`");
    expect(markdown.body).toContain("Security");
    expect(markdown.body).toContain("No performance measurements were recorded");

    const json = await injectAuthed({ method: "GET", url: `/runs/${runId}/report?format=json` });
    expect(json.statusCode).toBe(200);
    expect(json.headers["content-type"]).toBe("application/json; charset=utf-8");
    expect(json.headers["content-disposition"]).toBe(`attachment; filename="silly-rabbit-run-${runId}.json"`);
    expect(json.headers["x-content-type-options"]).toBe("nosniff");
    const report = json.json<{ run: { id: string; authProfile: string; pillars: string[] }; findings: { activeCount: number } }>();
    expect(report.run).toMatchObject({ id: runId, authProfile: "work-login", pillars: ["security"] });
    expect(report.findings.activeCount).toBeGreaterThan(0);

    const html = await injectAuthed({ method: "GET", url: `/runs/${runId}/report?format=html` });
    expect(html.statusCode).toBe(200);
    expect(html.headers["content-type"]).toBe("text/html; charset=utf-8");
    expect(html.headers["content-disposition"]).toBe(`attachment; filename="silly-rabbit-run-${runId}.html"`);
    expect(html.headers["x-content-type-options"]).toBe("nosniff");
    expect(html.headers["content-security-policy"]).toBe("default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'");
    expect(html.body).toContain("<h1>Silly Rabbit audit report</h1>");

    for (const response of [markdown, json, html]) {
      expect(response.headers["cache-control"]).toBe("no-store");
    }

    for (const body of [markdown.body, json.body, html.body]) {
      expect(body).not.toContain(SECRET_QUERY_VALUE);
      expect(body).not.toContain(SECRET_COOKIE_VALUE);
      expect(body).not.toContain(PROFILE_COOKIE_SECRET);
      expect(body).not.toContain(storageStateDirectory);
    }
  });

  it("runs the default (all pillars) audit and reports the performance summary table", async () => {
    const started = await launch({ pillars: ["uiux", "security", "features", "performance"] });
    const { runId } = started.json<{ runId: string }>();
    await waitForRun(deps.runRepo, runId);

    const markdown = (await injectAuthed({ method: "GET", url: `/runs/${runId}/report` })).body;
    expect(markdown).toContain("| Pages measured | 1 |");
    expect(markdown).toContain("| Slow requests | 1 |");
    expect(markdown).toContain("| Oversized assets | 1 |");
    expect(markdown).toContain("### Performance");
    expect(markdown).not.toContain(SECRET_QUERY_VALUE);
  });

  it("does not let a pillar selection re-enable an audit the operator disabled", async () => {
    const operatorOffApp = buildApp({ ...deps, audit: { ...STRICT_AUDIT, securityEnabled: false } });
    const login = await operatorOffApp.inject({ method: "POST", url: "/auth/login", payload: { password: deps.dashboardPassword } });
    const cookie = login.cookies.map((entry) => `${entry.name}=${entry.value}`).join("; ");
    const started = await operatorOffApp.inject({
      method: "POST",
      url: "/runs",
      headers: { cookie },
      payload: { mode: "smoke", targetBaseUrl: target.baseUrl, pillars: ["security", "performance"] },
    });
    const { runId } = started.json<{ runId: string }>();
    await waitForRun(deps.runRepo, runId);
    const findings = await deps.findingRepo.listByRun(runId);
    expect(findings.some((finding) => finding.type === "SECURITY")).toBe(false);
    expect(findings.some((finding) => finding.type === "PERFORMANCE")).toBe(true);
    await operatorOffApp.close();
  });

  it("rejects an unknown format, an unknown run and unsafe ids without leaking anything", async () => {
    expect((await injectAuthed({ method: "GET", url: "/runs/anything/report?format=pdf" })).statusCode).toBe(400);
    const missing = await injectAuthed({ method: "GET", url: "/runs/00000000-0000-4000-8000-000000000000/report" });
    expect(missing.statusCode).toBe(404);
    expect(missing.headers["content-disposition"]).toBeUndefined();
  });

  it("exports the same report through the export_run_report MCP tool", async () => {
    const listed = await deps.runRepo.list({ limit: 1, offset: 0 });
    const runId = listed.runs[0]?.id ?? "";
    const markdown = await client.callTool({ name: "export_run_report", arguments: { runId } });
    expect((markdown.content as Array<{ text: string }>)[0]?.text).toContain("# Silly Rabbit audit report");
    const json = await client.callTool({ name: "export_run_report", arguments: { runId, format: "json" } });
    expect(JSON.parse((json.content as Array<{ text: string }>)[0]?.text ?? "{}")).toMatchObject({ schemaVersion: 1, run: { id: runId } });
    const missing = await client.callTool({ name: "export_run_report", arguments: { runId: "nope" } });
    expect(missing.isError).toBe(true);
  });
});
