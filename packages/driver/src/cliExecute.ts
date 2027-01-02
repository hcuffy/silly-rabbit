import type { AnthropicLike } from "@silly-rabbit/engine";
import {
  assertAllowedUrl,
  assertNotProductionUrl,
  buildTargetProfileOverrides,
  lowerBudgetCap,
  parseAllowedDomains,
  parseProductionUrlPatterns,
  readOptionalPositiveInteger,
  type Finding,
} from "@silly-rabbit/shared";
import { resolveCredentialEncryptionKey } from "@silly-rabbit/shared/node";
import { MongoClient } from "mongodb";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { extractAuthOutcome } from "./authentication.js";
import { MOCK_BASE_URL, runCharterAgainstLocalStore } from "./charterLocalRun.js";
import type { CliRunRequest } from "./cliRunRequests.js";
import { incrementAndGetRunNumber, resolveCycleByNameOrId } from "./cycleStore.js";
import type { LoginCreds } from "./login.js";
import type { MockVariant } from "./mock/pages.js";
import { tracePathForVideo } from "./runTrace.js";
import { RunStore, type RunStoreConnection } from "./runStore.js";
import { resolveStorageStateDirectory } from "./storageStateStore.js";
import { loadProfileLogin, type ProfileLogin } from "./profileLogin.js";
import { resolveTargetProfileByNameOrId } from "./targetProfileStore.js";
import { getTriggeredBy } from "./triggeredBy.js";

const DEFAULT_CREDENTIAL_ENCRYPTION_KEY_PATH = "../../.silly-rabbit/credential-encryption-key";

const MONGO_SELECTION_TIMEOUT_MS = 3000;
const LOGIN_REQUEST_VARS = ["TARGET_LOGIN_URL", "TARGET_EMAIL", "TARGET_PASSWORD"] as const;
const REQUIRED_REAL_TARGET_VARS = [
  "TARGET_LOGIN_URL",
  "TARGET_EMAIL",
  "TARGET_PASSWORD",
  "TARGET_EMAIL_SELECTOR",
  "TARGET_PASSWORD_SELECTOR",
  "TARGET_SUBMIT_SELECTOR",
] as const;

export interface CliRunContext {
  mongoConnection: RunStoreConnection;
  judgeClientFactory: () => AnthropicLike;
  statePath: string;
  outputDirectory: string;
  variant: MockVariant;
  cycle?: string;
  maxLlmCalls: number;
  maxUsdPerRun: number;
}

function resolveRealTargetLoginCreds(): LoginCreds | undefined {
  const baseUrl = process.env.TARGET_BASE_URL;
  if (!baseUrl || !LOGIN_REQUEST_VARS.some((name) => process.env[name])) {
    return undefined;
  }

  const missing = REQUIRED_REAL_TARGET_VARS.filter((name) => !process.env[name]);
  if (missing.length > 0) {
    throw new Error(`target login is configured but missing required env var(s): ${missing.join(", ")}`);
  }

  return {
    loginUrl: process.env.TARGET_LOGIN_URL!,
    email: process.env.TARGET_EMAIL!,
    password: process.env.TARGET_PASSWORD!,
    emailSelector: process.env.TARGET_EMAIL_SELECTOR!,
    passwordSelector: process.env.TARGET_PASSWORD_SELECTOR!,
    submitSelector: process.env.TARGET_SUBMIT_SELECTOR!,
    nextSelector: process.env.TARGET_NEXT_SELECTOR,
    timeoutMs: readOptionalPositiveInteger(process.env, "TIMEOUT_MS"),
    loginReadyTimeoutMs: readOptionalPositiveInteger(process.env, "LOGIN_READY_TIMEOUT_MS"),
  };
}

function existingTracePath(videoPath: string | undefined): string | undefined {
  const tracePath = videoPath ? tracePathForVideo(videoPath) : undefined;
  return tracePath && existsSync(tracePath) ? tracePath : undefined;
}

export async function connectCliMongo(uri: string): Promise<RunStoreConnection> {
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: MONGO_SELECTION_TIMEOUT_MS });
  try {
    await client.connect();
  } catch (error) {
    await client.close();
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`cannot reach MongoDB (${reason}). Start it with "pnpm db:up" or point MONGO_URI at a running server.`, { cause: error });
  }
  return { client, db: client.db() };
}

async function resolveCycleFields(context: CliRunContext): Promise<{ cycleId?: string; cycleRunNumber?: number }> {
  if (!context.cycle) {
    return {};
  }
  const cycle = await resolveCycleByNameOrId(context.mongoConnection.db, context.cycle);
  if (!cycle) {
    throw new Error(`cycle not found: "${context.cycle}"`);
  }
  const cycleRunNumber = await incrementAndGetRunNumber(context.mongoConnection.db, cycle.id);
  return cycleRunNumber === undefined ? {} : { cycleId: cycle.id, cycleRunNumber };
}

export async function executeCliRun(request: CliRunRequest, context: CliRunContext): Promise<Finding[]> {
  let loginCreds = resolveRealTargetLoginCreds();
  let baseUrl = process.env.TARGET_BASE_URL?.trim() || MOCK_BASE_URL;
  let allowedDomains = parseAllowedDomains(process.env.ALLOWED_DOMAINS);
  let locationsPath = process.env.TARGET_LOCATIONS_PATH || undefined;
  let loginUrl: string | undefined;
  let storedLogin: ProfileLogin | undefined;
  let profileLogin: { profileId?: string; authProfile?: string } = {};
  const productionUrlPatterns = parseProductionUrlPatterns(process.env.PROD_URL_PATTERNS);

  if (request.profile) {
    const credentialEncryptionKeyPath = process.env.CREDENTIAL_ENCRYPTION_KEY_PATH || DEFAULT_CREDENTIAL_ENCRYPTION_KEY_PATH;
    const credentialEncryptionKey = await resolveCredentialEncryptionKey(process.env, credentialEncryptionKeyPath);
    const profile = await resolveTargetProfileByNameOrId(context.mongoConnection.db, request.profile, credentialEncryptionKey);
    if (!profile) {
      throw new Error(`target profile not found: "${request.profile}"`);
    }

    const overrides = buildTargetProfileOverrides(profile);
    loginCreds = overrides.loginCreds;
    baseUrl = overrides.baseUrl;
    allowedDomains = overrides.allowedDomains;
    locationsPath = overrides.charterNav.locationsPath;
    loginUrl = overrides.loginUrl;
    profileLogin = { profileId: overrides.profileId, authProfile: overrides.authProfile };
    storedLogin = loginCreds ? undefined : await loadProfileLogin(resolveStorageStateDirectory(process.env), overrides);
  }
  if (request.target) {
    baseUrl = request.target;
  }

  const usesRealTarget =
    Boolean(request.profile) || Boolean(loginCreds) || request.target !== undefined || Boolean(process.env.TARGET_BASE_URL?.trim());
  if (usesRealTarget) {
    assertAllowedUrl(baseUrl, allowedDomains);
    assertNotProductionUrl(baseUrl, productionUrlPatterns);
  }
  if (loginCreds) {
    assertAllowedUrl(loginCreds.loginUrl, allowedDomains);
    assertNotProductionUrl(loginCreds.loginUrl, productionUrlPatterns);
  }

  const cycleFields = await resolveCycleFields(context);
  const runStore = new RunStore(context.mongoConnection.db);
  const mongoRunId = randomUUID();
  await runStore.create({
    id: mongoRunId,
    charter: request.charter,
    mode: request.mode,
    targetBaseUrl: baseUrl,
    status: "RUNNING",
    startedAt: new Date(),
    stepsUsed: 0,
    llmCallsUsed: 0,
    costUsd: 0,
    triggeredBy: getTriggeredBy(),
    ...cycleFields,
  });

  try {
    const result = await runCharterAgainstLocalStore({
      charter: request.charter,
      mode: request.mode,
      routes: request.routes,
      runId: request.runId,
      statePath: context.statePath,
      outputDirectory: context.outputDirectory,
      judgeClientFactory: context.judgeClientFactory,
      baseUrl: usesRealTarget ? baseUrl : undefined,
      variant: context.variant,
      loginCreds,
      storageState: storedLogin?.storageState,
      storageStateCapturedAt: storedLogin?.capturedAt,
      loginUrl,
      ...profileLogin,
      allowedDomains,
      productionUrlPatterns,
      locationsPath,
      maxSteps: request.budget.maxSteps,
      maxLlmCalls: lowerBudgetCap(context.maxLlmCalls, request.budget.maxLlmCalls),
      maxUsdPerRun: lowerBudgetCap(context.maxUsdPerRun, request.budget.maxUsdPerRun),
      recordVideo: request.recordVideo,
    });

    await runStore.updateStatus(mongoRunId, {
      status: "COMPLETED",
      finishedAt: new Date(),
      stepsUsed: result.stepsUsed,
      llmCallsUsed: result.llmCallsUsed,
      costUsd: result.costUsd,
      authOutcome: result.authOutcome,
    });

    console.log(
      JSON.stringify(
        {
          runId: request.runId,
          mode: request.mode,
          triggeredBy: getTriggeredBy(),
          newBaselines: result.newBaselines,
          findings: result.findings,
          flakyScreenIds: result.flakyScreenIds,
          reproSpecPaths: result.reproSpecPaths,
          videoPath: result.videoPath,
          tracePath: existingTracePath(result.videoPath),
        },
        null,
        2,
      ),
    );
    return result.findings;
  } catch (error) {
    await runStore.updateStatus(mongoRunId, {
      status: "FAILED",
      finishedAt: new Date(),
      error: error instanceof Error ? error.message : String(error),
      authOutcome: extractAuthOutcome(error),
    });
    throw error;
  }
}
