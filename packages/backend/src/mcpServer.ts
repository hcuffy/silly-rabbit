import "dotenv/config";
import { readStepScreenshotLimits } from "./stepScreenshotLimits.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import Anthropic from "@anthropic-ai/sdk";
import { assertRunModelsPriced } from "@silly-rabbit/engine";
import { createDefaultLlmRuntime, resolveStorageStateDirectory, type LoginCreds } from "@silly-rabbit/driver";
import {
  readOptionalPositiveInteger,
  readPositiveInteger,
  readPositiveNumber,
  resolveAuditConfig,
  readNonNegativeInteger,
  readNonNegativeNumber,
  resolveMongoUri,
} from "@silly-rabbit/shared";
import { resolveCredentialEncryptionKey } from "@silly-rabbit/shared/node";
import { closeMongo, connectMongo } from "./db/connection.js";
import { registerMcpCancelDeleteTools } from "./mcpCancelDeleteTools.js";
import { registerMcpNavMapTools } from "./mcpNavMapTools.js";
import { registerMcpReportTools } from "./mcpReportTools.js";
import { registerMcpTools, type McpToolDeps } from "./mcpTools.js";
import { AppMapRepo } from "./repos/appMapRepo.js";
import { BaselineRepo } from "./repos/baselineRepo.js";
import { FindingRepo } from "./repos/findingRepo.js";
import { CycleRepo } from "./repos/cycleRepo.js";
import { LearningRepo } from "./repos/learningRepo.js";
import { NavMapRepo } from "./repos/navMapRepo.js";
import { resolveTraceSettings } from "./runTraceStore.js";
import { RunRepo } from "./repos/runRepo.js";
import { SessionRecordingRepo } from "./repos/sessionRecordingRepo.js";
import { SessionReplayRunRepo } from "./repos/sessionReplayRunRepo.js";
import { TargetProfileRepo } from "./repos/targetProfileRepo.js";
import { TestRunRepo } from "./repos/testRunRepo.js";
import {
  assertNotDestructive,
  DEFAULT_DESTRUCTIVE_PATTERNS,
  parseAllowedDomains,
  parseProductionUrlPatterns,
  warnIfAllowedDomainsEmpty,
} from "./safety.js";

const BYTES_PER_MB = 1024 * 1024;
const DEFAULT_SCREENSHOT_STORAGE_CAP_MB = 500;
const DEFAULT_VIDEO_STORAGE_CAP_MB = 2048;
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

async function main(): Promise<void> {
  assertRunModelsPriced();
  const mongoUri = resolveMongoUri(process.env);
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
  const loginCreds = parseLoginCreds(process.env);
  const storageState = process.env.STORAGE_STATE_PATH || undefined;
  const storageStateDirectory = resolveStorageStateDirectory(process.env);
  const allowedDomains = parseAllowedDomains(process.env.ALLOWED_DOMAINS);
  warnIfAllowedDomainsEmpty(allowedDomains);
  const productionUrlPatterns = parseProductionUrlPatterns(process.env.PROD_URL_PATTERNS);
  const charterNav = { locationsPath: process.env.TARGET_LOCATIONS_PATH || undefined };

  const credentialEncryptionKeyPath = process.env.CREDENTIAL_ENCRYPTION_KEY_PATH || DEFAULT_CREDENTIAL_ENCRYPTION_KEY_PATH;
  const credentialEncryptionKey = await resolveCredentialEncryptionKey(process.env, credentialEncryptionKeyPath);

  const connection = await connectMongo(mongoUri);

  const runRepo = new RunRepo(connection.db);
  const findingRepo = new FindingRepo(connection.db);
  const baselineRepo = new BaselineRepo(connection.db);
  const appMapRepo = new AppMapRepo(connection.db);
  const testRunRepo = new TestRunRepo(connection.db);
  const learningRepo = new LearningRepo(connection.db);
  const sessionRecordingRepo = new SessionRecordingRepo(connection.db);
  const sessionReplayRunRepo = new SessionReplayRunRepo(connection.db);
  const targetProfileRepo = new TargetProfileRepo(connection.db, credentialEncryptionKey);
  const navMapRepo = new NavMapRepo(connection.db);
  const cycleRepo = new CycleRepo(connection.db);
  await runRepo.ensureIndexes();
  await findingRepo.ensureIndexes();
  await testRunRepo.ensureIndexes();
  await learningRepo.ensureIndexes();
  await sessionRecordingRepo.ensureIndexes();
  await sessionReplayRunRepo.ensureIndexes();
  await targetProfileRepo.ensureIndexes();
  await navMapRepo.ensureIndexes();
  await cycleRepo.ensureIndexes();
  await cycleRepo.ensureDefaultCycle();

  let judgeClient: Anthropic | undefined;
  const judgeClientFactory = (): Anthropic => (judgeClient ??= new Anthropic());

  const mcpToolDeps: McpToolDeps = {
    runRepo,
    findingRepo,
    baselineRepo,
    appMapRepo,
    testRunRepo,
    learningRepo,
    sessionRecordingRepo,
    sessionReplayRunRepo,
    targetProfileRepo,
    navMapRepo,
    cycleRepo,
    reproSpecDirectory,
    screenshotDirectory,
    screenshotStorageCapBytes,
    stepScreenshotMaxPerRun,
    stepScreenshotStorageCapBytes,
    videoDirectory,
    traceDirectory,
    recordTrace,
    videoStorageCapBytes,
    judgeClientFactory,
    llmRuntime: createDefaultLlmRuntime(process.env),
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
    onBeforeAction: (action) => assertNotDestructive(action, DEFAULT_DESTRUCTIVE_PATTERNS),
  };

  const mcpServer = new McpServer({ name: "silly-rabbit", version: "1.0.0" });
  registerMcpTools(mcpServer, mcpToolDeps);
  registerMcpCancelDeleteTools(mcpServer, mcpToolDeps);
  registerMcpNavMapTools(mcpServer, mcpToolDeps);
  registerMcpReportTools(mcpServer, mcpToolDeps);

  const transport = new StdioServerTransport();
  await mcpServer.connect(transport);

  process.on("SIGINT", () => void closeMongo(connection).then(() => process.exit(0)));
  process.on("SIGTERM", () => void closeMongo(connection).then(() => process.exit(0)));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await main();
}
