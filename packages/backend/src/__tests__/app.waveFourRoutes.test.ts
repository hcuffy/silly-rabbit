import { MAX_AUTH_PROFILE_FILE_BYTES } from "@silly-rabbit/driver";
import type { AnthropicLike } from "@silly-rabbit/engine";
import type { Finding } from "@silly-rabbit/shared";
import type { FastifyInstance, InjectOptions, LightMyRequestResponse } from "fastify";
import { MongoMemoryServer } from "mongodb-memory-server";
import { randomUUID } from "node:crypto";
import { access, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp, type AppDeps } from "../app.js";
import { closeMongo, connectMongo, type MongoConnection } from "../db/connection.js";
import { ActiveTargetProfileRepo } from "../repos/activeTargetProfileRepo.js";
import { AppMapRepo } from "../repos/appMapRepo.js";
import { BaselineRepo } from "../repos/baselineRepo.js";
import { FeatureDocumentRepo } from "../repos/featureDocumentRepo.js";
import { FindingRepo } from "../repos/findingRepo.js";
import { LearningRepo } from "../repos/learningRepo.js";
import { RunRepo } from "../repos/runRepo.js";
import { SessionRecordingRepo } from "../repos/sessionRecordingRepo.js";
import { SessionReplayRunRepo } from "../repos/sessionReplayRunRepo.js";
import { TargetProfileRepo } from "../repos/targetProfileRepo.js";
import { TestRunRepo } from "../repos/testRunRepo.js";

function divergence(overrides: Partial<Finding> = {}): Finding {
  const now = new Date();
  return {
    id: randomUUID(),
    runId: "run-1",
    screenId: `screen-${randomUUID()}`,
    type: "STATE_DIVERGENCE",
    evidence: { ariaSnapshot: '- heading "New"', fingerprint: "new-fingerprint" },
    dedupKey: randomUUID(),
    status: "NEW",
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe("wave 4 HTTP routes", () => {
  let mongod: MongoMemoryServer;
  let connection: MongoConnection;
  let app: FastifyInstance;
  let sessionCookie: string;
  let deps: AppDeps;
  let findingRepo: FindingRepo;
  let baselineRepo: BaselineRepo;
  let targetProfileRepo: TargetProfileRepo;

  function injectAuthed(options: InjectOptions): Promise<LightMyRequestResponse> {
    return app.inject({ ...options, headers: { ...options.headers, cookie: sessionCookie } });
  }

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    connection = await connectMongo(mongod.getUri());
    findingRepo = new FindingRepo(connection.db);
    baselineRepo = new BaselineRepo(connection.db);
    targetProfileRepo = new TargetProfileRepo(connection.db, "c".repeat(64));
    const runConfigDirectory = await mkdtemp(join(tmpdir(), "silly-rabbit-config-w4-"));
    await writeFile(
      join(runConfigDirectory, "two.rabbit.yaml"),
      "fileType: silly-rabbit/run/v1\nname: two\ntarget: http://mock.local\n" +
        "mode: charter\ncharters: [check locations list, check locations detail]\n",
    );
    deps = {
      runRepo: new RunRepo(connection.db),
      findingRepo,
      baselineRepo,
      appMapRepo: new AppMapRepo(connection.db),
      testRunRepo: new TestRunRepo(connection.db),
      learningRepo: new LearningRepo(connection.db),
      featureDocumentRepo: new FeatureDocumentRepo(connection.db),
      sessionRecordingRepo: new SessionRecordingRepo(connection.db),
      sessionReplayRunRepo: new SessionReplayRunRepo(connection.db),
      targetProfileRepo,
      activeTargetProfileRepo: new ActiveTargetProfileRepo(connection.db),
      reproSpecDirectory: await mkdtemp(join(tmpdir(), "silly-rabbit-repro-w4-")),
      screenshotDirectory: await mkdtemp(join(tmpdir(), "silly-rabbit-screenshot-w4-")),
      screenshotStorageCapBytes: 1_000_000_000,
      judgeClientFactory: (): AnthropicLike => ({
        messages: {
          create: () => {
            throw new Error("judge should not be called");
          },
        },
      }),
      allowedDomains: ["mock.local"],
      productionUrlPatterns: [],
      corsOrigins: ["http://localhost:5173"],
      dashboardPassword: "test-password",
      sessionSecret: "test-session-secret",
      cookieSecure: false,
      cookieSameSite: "lax",
      runConfigDirectory,
      maxConcurrentRuns: 1,
      storageStateDirectory: await mkdtemp(join(tmpdir(), "silly-rabbit-state-w4-")),
    };
    app = buildApp(deps);
    const login = await app.inject({ method: "POST", url: "/auth/login", payload: { password: deps.dashboardPassword } });
    sessionCookie = login.cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join("; ");
  }, 30_000);

  afterAll(async () => {
    await app.close();
    await closeMongo(connection);
    await mongod.stop();
  });

  it("answers 404 for a screenshot that retention already purged", async () => {
    const finding = divergence({ screenshotPath: "/nonexistent/a.png", beforeScreenshotPath: "/nonexistent/b.png" });
    await findingRepo.upsert(finding);

    expect((await injectAuthed({ method: "GET", url: `/findings/${finding.id}/screenshot` })).statusCode).toBe(404);
    expect((await injectAuthed({ method: "GET", url: `/findings/${finding.id}/pixel-diff` })).statusCode).toBe(404);
  });

  it("accepts a divergence as the new baseline and resolves the finding", async () => {
    const finding = divergence();
    await findingRepo.upsert(finding);

    const response = await injectAuthed({ method: "POST", url: `/findings/${finding.id}/accept-baseline` });

    expect(response.statusCode).toBe(204);
    expect((await baselineRepo.getByScreenIds([finding.screenId]))[0]).toMatchObject({
      fingerprint: "new-fingerprint",
      ariaSnapshotMasked: '- heading "New"',
    });
    expect(await findingRepo.get(finding.id)).toMatchObject({ status: "RESOLVED", humanVerdict: "intended_behavior" });
  });

  it("keeps an earlier before-image when a later finding on the same screen is accepted", async () => {
    const screenId = `screen-${randomUUID()}`;
    const acceptWithImage = async (contents: string, evidence: Finding["evidence"]): Promise<string> => {
      const screenshotPath = join(deps.screenshotDirectory, `${randomUUID()}.png`);
      await writeFile(screenshotPath, contents);
      const finding = divergence({ screenId, screenshotPath, evidence });
      await findingRepo.upsert(finding);
      await injectAuthed({ method: "POST", url: `/findings/${finding.id}/accept-baseline` });
      return (await baselineRepo.getByScreenIds([screenId]))[0]!.baselineScreenshotPath!;
    };

    const firstPath = await acceptWithImage("first", { ariaSnapshot: '- heading "New"', fingerprint: "new-fingerprint" });
    const secondPath = await acceptWithImage("second", {
      ariaSnapshot: '- heading "Newer"',
      ariaSnapshotBefore: '- heading "New"',
      fingerprint: "newer-fingerprint",
    });

    expect(secondPath).not.toBe(firstPath);
    expect(await readFile(firstPath, "utf8")).toBe("first");
  });

  it("refuses to baseline a finding that is not a state divergence", async () => {
    const finding = divergence({ type: "CONSOLE_ERROR" });
    await findingRepo.upsert(finding);

    expect((await injectAuthed({ method: "POST", url: `/findings/${finding.id}/accept-baseline` })).statusCode).toBe(400);
  });

  it("clears profile fields sent as null, including stored credentials", async () => {
    const created = await injectAuthed({
      method: "POST",
      url: "/target-profiles",
      payload: {
        name: "clearable",
        baseUrl: "http://mock.local",
        email: "user@example.com",
        password: "secret-value",
        emailSelector: "#email",
        allowedDomains: ["mock.local"],
      },
    });
    const { id } = created.json<{ id: string }>();

    await injectAuthed({ method: "PUT", url: `/target-profiles/${id}`, payload: { email: null, password: null, emailSelector: null } });
    const stored = await targetProfileRepo.get(id);

    expect(stored?.email).toBeUndefined();
    expect(stored?.password).toBeUndefined();
    expect(stored?.emailSelector).toBeUndefined();
    expect(stored?.name).toBe("clearable");
  });

  it("checks capture targets against the active profile's allowlist, as Quick Launch does", async () => {
    const created = await injectAuthed({
      method: "POST",
      url: "/target-profiles",
      payload: { name: "narrow", baseUrl: "https://profile-only.example", allowedDomains: ["profile-only.example"] },
    });
    const { id } = created.json<{ id: string }>();
    await injectAuthed({ method: "POST", url: `/target-profiles/${id}/activate` });

    const response = await injectAuthed({
      method: "POST",
      url: "/auth-profiles/capture",
      payload: { name: "outside-profile", targetUrl: "http://mock.local/login" },
    });
    await injectAuthed({ method: "DELETE", url: "/target-profiles/active" });

    expect(response.statusCode).toBe(403);
  });

  it("deletes a saved login that is too large to restore", async () => {
    const path = join(deps.storageStateDirectory!, "bloated.json");
    await writeFile(path, Buffer.alloc(MAX_AUTH_PROFILE_FILE_BYTES + 1));

    const deleted = await injectAuthed({ method: "DELETE", url: "/auth-profiles/bloated" });

    expect(deleted.statusCode).toBe(204);
    await expect(access(path)).rejects.toThrow();
  });

  it("starts none of a run file that exceeds the concurrency cap", async () => {
    const response = await injectAuthed({ method: "POST", url: "/runs/from-config", payload: { config: "two" } });

    expect(response.body).toContain("run slot");
    expect(response.statusCode).toBe(429);
    expect(response.json<{ runs: unknown[] }>().runs).toEqual([]);
    expect((await deps.runRepo.list({ limit: 10, offset: 0 })).total).toBe(0);
  });
});
