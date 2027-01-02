import "dotenv/config";
import { readStepScreenshotLimits } from "./stepScreenshotLimits.js";
import Anthropic from "@anthropic-ai/sdk";
import { assertRunModelsPriced } from "@silly-rabbit/engine";
import { createDefaultLlmRuntime, resolveStorageStateDirectory, type ActionDescriptor, type LoginCreds } from "@silly-rabbit/driver";
import { parseJudgeVideoMaxBytes, readNonNegativeInteger, readNonNegativeNumber, resolveMongoUri } from "@silly-rabbit/shared";
import { readOptionalPositiveInteger, readPositiveInteger, readPositiveNumber, resolveAuditConfig } from "@silly-rabbit/shared";
import { resolveCredentialEncryptionKey } from "@silly-rabbit/shared/node";
import { buildApp } from "./app.js";
import { closeAllLoginCaptures } from "./loginCaptureRegistry.js";
import { closeMongo, connectMongo } from "./db/connection.js";
import { ActiveCycleRepo } from "./repos/activeCycleRepo.js";
import { ActiveTargetProfileRepo } from "./repos/activeTargetProfileRepo.js";
import { AppMapRepo } from "./repos/appMapRepo.js";
import { BaselineRepo } from "./repos/baselineRepo.js";
import { CycleRepo } from "./repos/cycleRepo.js";
import { FeatureDocumentRepo } from "./repos/featureDocumentRepo.js";
import { FindingRepo } from "./repos/findingRepo.js";
import { LearningRepo } from "./repos/learningRepo.js";
import { NavMapRepo } from "./repos/navMapRepo.js";
import { resolveTraceSettings } from "./runTraceStore.js";
import { RunRepo } from "./repos/runRepo.js";
import { SessionRecordingRepo } from "./repos/sessionRecordingRepo.js";
import { SessionReplayRunRepo } from "./repos/sessionReplayRunRepo.js";
import { TargetProfileRepo } from "./repos/targetProfileRepo.js";
import { TestRunRepo } from "./repos/testRunRepo.js";
import { waitForInFlightRuns } from "./orchestrator.js";
import {
  assertAllowedUrl,
  assertNotDestructive,
  assertNotProductionUrl,
  assertRollbackDeleteAllowed,
  DEFAULT_DESTRUCTIVE_PATTERNS,
  parseAllowedDomains,
  parseProductionUrlPatterns,
  warnIfAllowedDomainsEmpty,
} from "./safety.js";
import { parseSafetyConfirmTimeoutMs } from "./safetyConfirmation.js";
import { resolveSessionSecret } from "./sessionSecret.js";
import { failStaleRuns } from "./staleRuns.js";

const SHUTDOWN_RUN_DRAIN_TIMEOUT_MS = 10_000;
const BYTES_PER_MB = 1024 * 1024;
const DEFAULT_SCREENSHOT_STORAGE_CAP_MB = 500;
const DEFAULT_VIDEO_STORAGE_CAP_MB = 2048;
const DEFAULT_SESSION_SECRET_PATH = "../../.silly-rabbit/session-secret";
const DEFAULT_CREDENTIAL_ENCRYPTION_KEY_PATH = "../../.silly-rabbit/credential-encryption-key";

function parseLoginCreds(environment: NodeJS.ProcessEnv): LoginCreds | undefined {
  const {
    TARGET_LOGIN_URL,
    TARGET_EMAIL,
    TARGET_PASSWORD,
    TARGET_EMAIL_SELECTOR,
    TARGET_PASSWORD_SELECTOR,
    TARGET_SUBMIT_SELECTOR,
    TARGET_NEXT_SELECTOR,
  } = environment;
  if (!TARGET_LOGIN_URL || !TARGET_EMAIL || !TARGET_PASSWORD || !TARGET_EMAIL_SELECTOR || !TARGET_PASSWORD_SELECTOR || !TARGET_SUBMIT_SELECTOR) {
    return undefined;
  }
  return {
    loginUrl: TARGET_LOGIN_URL,
    email: TARGET_EMAIL,
    password: TARGET_PASSWORD,
    emailSelector: TARGET_EMAIL_SELECTOR,
    passwordSelector: TARGET_PASSWORD_SELECTOR,
    submitSelector: TARGET_SUBMIT_SELECTOR,
    nextSelector: TARGET_NEXT_SELECTOR || undefined,
    timeoutMs: readOptionalPositiveInteger(environment, "TIMEOUT_MS"),
    loginReadyTimeoutMs: readOptionalPositiveInteger(environment, "LOGIN_READY_TIMEOUT_MS"),
  };
}

function parseCorsOrigins(environmentValue: string | undefined): string[] {
  return (environmentValue ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

function requireEnvironmentVariable(environment: NodeJS.ProcessEnv, name: string): string {
  const value = environment[name];
  if (!value) {
    throw new Error(`${name} environment variable is required`);
  }
  return value;
}

function parseCookieSameSite(environmentValue: string | undefined): "lax" | "none" | "strict" {
  if (environmentValue === "none" || environmentValue === "strict") {
    return environmentValue;
  }
  return "lax";
}

async function main(): Promise<void> {
  assertRunModelsPriced();
  const mongoUri = resolveMongoUri(process.env);
  const port = readPositiveInteger(process.env, "PORT", 8000);
  const reproSpecDirectory = process.env.REPRO_SPEC_DIR ?? "./repro-specs";
  const screenshotDirectory = process.env.SCREENSHOT_DIR ?? "./screenshots";
  const videoDirectory = process.env.RUN_VIDEO_DIR ?? "./run-videos";
  const { traceDirectory, recordTrace } = resolveTraceSettings(process.env);
  const screenshotStorageCapBytes = readPositiveNumber(process.env, "SCREENSHOT_STORAGE_CAP_MB", DEFAULT_SCREENSHOT_STORAGE_CAP_MB) * BYTES_PER_MB;
  const { stepScreenshotMaxPerRun, stepScreenshotStorageCapBytes } = readStepScreenshotLimits(process.env);
  const videoStorageCapBytes = readPositiveNumber(process.env, "VIDEO_STORAGE_CAP_MB", DEFAULT_VIDEO_STORAGE_CAP_MB) * BYTES_PER_MB;
  const maxLlmCalls = readNonNegativeInteger(process.env, "MAX_LLM_CALLS", 50);
  const maxUsdPerRun = readNonNegativeNumber(process.env, "MAX_USD_PER_RUN", 1.0);
  const maxSteps = readPositiveInteger(process.env, "MAX_STEPS", 200);
  const maxAgentTurns = readPositiveInteger(process.env, "MAX_AGENT_TURNS", 15);
  const maxConcurrentRuns = readPositiveInteger(process.env, "MAX_CONCURRENT_RUNS", 3);
  resolveAuditConfig(process.env);
  const sessionCaptureDirectory = process.env.SESSION_CAPTURE_DIR || undefined;
  const judgeVideoMaxBytes = parseJudgeVideoMaxBytes(process.env.JUDGE_VIDEO_MAX_BYTES);
  const safetyConfirmTimeoutMs = parseSafetyConfirmTimeoutMs(process.env.SAFETY_CONFIRM_TIMEOUT_MS);
  const loginCreds = parseLoginCreds(process.env);
  const storageState = process.env.STORAGE_STATE_PATH || undefined;
  const storageStateDirectory = resolveStorageStateDirectory(process.env);
  const allowedDomains = parseAllowedDomains(process.env.ALLOWED_DOMAINS);
  warnIfAllowedDomainsEmpty(allowedDomains);
  const productionUrlPatterns = parseProductionUrlPatterns(process.env.PROD_URL_PATTERNS);
  const corsOrigins = parseCorsOrigins(process.env.CORS_ORIGIN ?? "http://localhost:5173");
  const charterNav = { locationsPath: process.env.TARGET_LOCATIONS_PATH || undefined };
  const runConfigDirectory = process.env.RUN_CONFIG_DIR || undefined;
  const dashboardPassword = requireEnvironmentVariable(process.env, "DASHBOARD_PASSWORD");
  const sessionSecretPath = process.env.SESSION_SECRET_PATH || DEFAULT_SESSION_SECRET_PATH;
  const sessionSecret = await resolveSessionSecret(process.env, sessionSecretPath);
  const credentialEncryptionKeyPath = process.env.CREDENTIAL_ENCRYPTION_KEY_PATH || DEFAULT_CREDENTIAL_ENCRYPTION_KEY_PATH;
  const credentialEncryptionKey = await resolveCredentialEncryptionKey(process.env, credentialEncryptionKeyPath);
  const cookieSecure = process.env.COOKIE_SECURE === "true";
  const cookieSameSite = parseCookieSameSite(process.env.COOKIE_SAME_SITE);
  const trustProxy = process.env.TRUST_PROXY === "true";

  const connection = await connectMongo(mongoUri);

  const runRepo = new RunRepo(connection.db);
  const findingRepo = new FindingRepo(connection.db);
  const baselineRepo = new BaselineRepo(connection.db);
  const appMapRepo = new AppMapRepo(connection.db);
  const testRunRepo = new TestRunRepo(connection.db);
  const learningRepo = new LearningRepo(connection.db);
  const featureDocumentRepo = new FeatureDocumentRepo(connection.db);
  const sessionRecordingRepo = new SessionRecordingRepo(connection.db);
  const sessionReplayRunRepo = new SessionReplayRunRepo(connection.db);
  const targetProfileRepo = new TargetProfileRepo(connection.db, credentialEncryptionKey);
  const activeTargetProfileRepo = new ActiveTargetProfileRepo(connection.db);
  const navMapRepo = new NavMapRepo(connection.db);
  const cycleRepo = new CycleRepo(connection.db);
  const activeCycleRepo = new ActiveCycleRepo(connection.db);
  await runRepo.ensureIndexes();
  await findingRepo.ensureIndexes();
  await testRunRepo.ensureIndexes();
  await learningRepo.ensureIndexes();
  await featureDocumentRepo.ensureIndexes();
  await sessionRecordingRepo.ensureIndexes();
  await sessionReplayRunRepo.ensureIndexes();
  await targetProfileRepo.ensureIndexes();
  await navMapRepo.ensureIndexes();
  await cycleRepo.ensureIndexes();
  await cycleRepo.ensureDefaultCycle();
  await failStaleRuns({ runRepo, sessionReplayRunRepo, testRunRepo });

  let judgeClient: Anthropic | undefined;
  const judgeClientFactory = (): Anthropic => (judgeClient ??= new Anthropic());
  const llmRuntime = createDefaultLlmRuntime(process.env);

  const app = buildApp({
    runRepo,
    findingRepo,
    baselineRepo,
    appMapRepo,
    testRunRepo,
    learningRepo,
    featureDocumentRepo,
    sessionRecordingRepo,
    sessionReplayRunRepo,
    targetProfileRepo,
    activeTargetProfileRepo,
    navMapRepo,
    cycleRepo,
    activeCycleRepo,
    reproSpecDirectory,
    screenshotDirectory,
    screenshotStorageCapBytes,
    stepScreenshotMaxPerRun,
    stepScreenshotStorageCapBytes,
    videoDirectory,
    traceDirectory,
    recordTrace,
    videoStorageCapBytes,
    judgeVideoMaxBytes,
    safetyConfirmTimeoutMs,
    judgeClientFactory,
    llmRuntime,
    maxAgentTurns,
    maxLlmCalls,
    maxUsdPerRun,
    maxSteps,
    maxConcurrentRuns,
    sessionCaptureDirectory,
    loginCreds,
    storageState,
    storageStateDirectory,
    allowedDomains,
    productionUrlPatterns,
    charterNav,
    runConfigDirectory,
    corsOrigins,
    dashboardPassword,
    sessionSecret,
    cookieSecure,
    cookieSameSite,
    trustProxy,
    onBeforeNavigate: (url) => {
      assertAllowedUrl(url, allowedDomains);
      assertNotProductionUrl(url, productionUrlPatterns);
    },
    onBeforeAction: (action: ActionDescriptor) => assertNotDestructive(action, DEFAULT_DESTRUCTIVE_PATTERNS),
    onBeforeRollbackDelete: (action: ActionDescriptor, verifiedMarkerMatch: boolean) => assertRollbackDeleteAllowed(action, verifiedMarkerMatch),
  });

  const shutdown = async (): Promise<void> => {
    await app.close();
    await closeAllLoginCaptures();
    await waitForInFlightRuns(SHUTDOWN_RUN_DRAIN_TIMEOUT_MS);
    await closeMongo(connection);
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());

  await app.listen({ port, host: "0.0.0.0" });
  console.log(`Silly Rabbit backend ready at http://localhost:${port}`);
}

await main();
