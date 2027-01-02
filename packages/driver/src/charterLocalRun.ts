import {
  deriveScreenId,
  needsConfirmation,
  originOf,
  redactSensitiveQueryValues,
  runEngineLoop,
  type AnthropicLike,
  type JudgeRunOptions,
  type JudgeVideoSource,
} from "@silly-rabbit/engine";
import {
  DEFAULT_JUDGE_VIDEO_MAX_BYTES,
  resolveAuditConfig,
  type AuditConfig,
  type AuthOutcome,
  type Finding,
  type JudgeEvidence,
  type PerformanceSummary,
  type RouteScope,
  type RunMode,
} from "@silly-rabbit/shared";
import {
  assertAllowedUrl,
  assertNotDestructive,
  assertNotProductionUrl,
  buildNavigationAllowedCheck,
  DEFAULT_DESTRUCTIVE_PATTERNS,
  type ActionDescriptor,
} from "@silly-rabbit/shared";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { loadJudgeVideoAttachment } from "./confinedVideo.js";
import { explore } from "./explore.js";
import { launchChromium } from "./launchChromium.js";
import { createLocalEngineStore, type EngineStore } from "./engineStore.js";
import type { LoginCreds } from "./login.js";
import type { BrowserStorageState } from "./storageStateStore.js";
import type { MockSeed, MockVariant } from "./mock/pages.js";
import { MOCK_BASE_URL } from "./mock/constants.js";
import { installMockTarget } from "./mock/routes.js";
import { generateReproSpec } from "./reproSpec.js";
import { toTraceFileName, toVideoFileName } from "./videoFileName.js";

export { MOCK_BASE_URL };
export const DEFAULT_LOCAL_STORE_PATH = ".silly-rabbit/driver-state.json";

export interface CharterLocalRunOptions {
  charter: string;
  mode?: RunMode;
  routes?: RouteScope;
  runId: string;
  statePath: string;
  engineStore?: EngineStore;
  storeRunId?: string;
  recordTrace?: boolean;
  outputDirectory: string;
  judgeClientFactory: () => AnthropicLike;
  judgeOptions?: Omit<JudgeRunOptions, "clientFactory">;
  baseUrl?: string;
  variant?: MockVariant;
  loginCreds?: LoginCreds;
  storageState?: BrowserStorageState;
  storageStateCapturedAt?: Date;
  loginUrl?: string;
  allowedDomains?: readonly string[];
  productionUrlPatterns?: readonly RegExp[];
  locationsPath?: string;
  maxLlmCalls?: number;
  maxUsdPerRun?: number;
  maxSteps?: number;
  recordVideo?: boolean;
  judgeVideoMaxBytes?: number;
  audit?: AuditConfig;
}

export interface CharterLocalRunResult {
  runId: string;
  newBaselines: number;
  findings: Finding[];
  flakyScreenIds: string[];
  reproSpecPaths: string[];
  llmCallsUsed: number;
  costUsd: number;
  stepsUsed: number;
  authOutcome?: AuthOutcome;
  videoPath?: string;
  tracePath?: string;
  judgeEvidence?: JudgeEvidence;
  performanceSummary?: PerformanceSummary;
}

function buildSeed(): MockSeed {
  return { recordId: randomUUID(), timestamp: new Date().toISOString(), count: 12 };
}

export async function runCharterAgainstLocalStore(options: CharterLocalRunOptions): Promise<CharterLocalRunResult> {
  const {
    charter,
    mode,
    routes,
    runId,
    statePath,
    outputDirectory,
    judgeClientFactory,
    loginCreds,
    storageState,
    storageStateCapturedAt,
    loginUrl,
    locationsPath,
    maxLlmCalls,
    maxUsdPerRun,
    maxSteps,
    recordVideo,
  } = options;
  const usingMock = options.baseUrl === undefined && loginCreds === undefined && storageState === undefined;
  const baseUrl = options.baseUrl ?? MOCK_BASE_URL;
  const variant = options.variant ?? "baseline";
  const allowedDomains = options.allowedDomains ?? [];
  const productionUrlPatterns = options.productionUrlPatterns ?? [];

  if (loginCreds) {
    assertAllowedUrl(baseUrl, allowedDomains);
    assertNotProductionUrl(baseUrl, productionUrlPatterns);
    assertAllowedUrl(loginCreds.loginUrl, allowedDomains);
    assertNotProductionUrl(loginCreds.loginUrl, productionUrlPatterns);
  } else if (!usingMock) {
    assertAllowedUrl(baseUrl, allowedDomains);
    assertNotProductionUrl(baseUrl, productionUrlPatterns);
  }

  const applyNavigationGuards = Boolean(loginCreds) || !usingMock;
  const audit = options.audit ?? resolveAuditConfig(process.env);
  const seed = buildSeed();
  const browser = await launchChromium();
  try {
    const store = options.engineStore ?? createLocalEngineStore(statePath);
    let tracePath: string | undefined;
    const traceDestinationPath = join(outputDirectory, "traces", toTraceFileName(runId));
    let authOutcome: AuthOutcome | undefined;
    let videoPath: string | undefined;
    const destinationPath = join(outputDirectory, "videos", toVideoFileName(runId));
    const observations = await explore({
      charter,
      mode,
      routes,
      maxSteps,
      baseUrl,
      browser,
      isSuspectObservation: async (observation) => {
        const { screenId } = deriveScreenId(observation);
        const baselines = mode === "smoke" ? [] : await store.loadBaselines([screenId]);
        const baseline = baselines.find((candidate) => candidate.screenId === screenId);
        return needsConfirmation(observation, baseline);
      },
      loginCreds,
      storageState,
      storageStateCapturedAt,
      loginUrl,
      onAuthOutcome: (outcome) => {
        authOutcome = outcome;
      },
      installRoutes: usingMock ? (context) => installMockTarget(context, variant, seed) : undefined,
      charterNav: { locationsPath },
      audit,
      recordTrace: options.recordTrace
        ? {
            destinationPath: traceDestinationPath,
            onSaved: () => {
              tracePath = traceDestinationPath;
            },
          }
        : undefined,
      recordVideo: recordVideo
        ? {
            destinationPath,
            onSaved: () => {
              videoPath = destinationPath;
            },
          }
        : undefined,
      onBeforeNavigate: applyNavigationGuards
        ? (url) => {
            assertAllowedUrl(url, allowedDomains);
            assertNotProductionUrl(url, productionUrlPatterns);
          }
        : undefined,
      isNavigationAllowed: applyNavigationGuards ? buildNavigationAllowedCheck(allowedDomains, productionUrlPatterns) : undefined,
      onBeforeAction: applyNavigationGuards ? (action: ActionDescriptor) => assertNotDestructive(action, DEFAULT_DESTRUCTIVE_PATTERNS) : undefined,
    });

    const judgeVideo: JudgeVideoSource = videoPath
      ? () =>
          loadJudgeVideoAttachment({
            directory: join(outputDirectory, "videos"),
            candidatePath: videoPath ?? destinationPath,
            maxBytes: options.judgeVideoMaxBytes ?? DEFAULT_JUDGE_VIDEO_MAX_BYTES,
          })
      : { kind: "unavailable", reason: "no_video" };

    const screenIds = observations.map((observation) => deriveScreenId(observation).screenId);
    const existingBaselines = await store.loadBaselines(screenIds);
    const existingFindings = await store.loadFindings(screenIds, [...new Set(observations.map((observation) => originOf(observation.url)))]);
    const output = await runEngineLoop({
      runId: options.storeRunId ?? runId,
      charter,
      mode,
      observations,
      existingBaselines,
      existingFindings,
      audit,
      judge: { ...options.judgeOptions, clientFactory: judgeClientFactory, video: judgeVideo },
      maxLlmCalls,
      maxUsdPerRun,
    });

    const urlByScreenId = new Map(observations.map((observation) => [deriveScreenId(observation).screenId, observation.url]));
    const reproSpecPaths: string[] = [];
    for (const finding of output.findings) {
      if (finding.verdict !== "REGRESSION") {
        continue;
      }
      const url = urlByScreenId.get(finding.screenId);
      if (!url) {
        continue;
      }
      await mkdir(outputDirectory, { recursive: true });
      const specPath = join(outputDirectory, `${finding.id}.spec.ts`);
      await writeFile(specPath, generateReproSpec({ finding, url: redactSensitiveQueryValues(url) }), "utf8");
      reproSpecPaths.push(specPath);
    }

    await store.save(output);
    return {
      runId,
      newBaselines: output.baselines.length,
      findings: output.findings,
      flakyScreenIds: output.flakyScreenIds,
      reproSpecPaths,
      llmCallsUsed: output.llmCallsUsed,
      costUsd: output.costUsd,
      stepsUsed: observations.length,
      authOutcome,
      videoPath,
      tracePath,
      judgeEvidence: output.judgeEvidence,
      performanceSummary: output.performanceSummary,
    };
  } finally {
    await browser.close();
  }
}
