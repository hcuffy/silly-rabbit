import { buildNavigationAllowedCheck, SafetyViolation } from "@silly-rabbit/shared";
import type { Browser, BrowserContext, Page } from "playwright";
import { stripVTControlCharacters } from "node:util";
import { installNavigationGuard } from "../navigationGuard.js";
import { resolveStorageStateDirectory } from "../storageStateStore.js";
import { startAttemptRecorder, type ArtifactOptions, type AttemptRecorder } from "./artifacts.js";
import { loadAuthProfileState } from "./authProfile.js";
import { expandTestSteps } from "./expandSteps.js";
import { performStep, type StepContext } from "./performStep.js";
import type { ExecutedTest, ExecutedTestStep, LoadedModule, LoadedTest, PlannedStep, StepKind } from "./types.js";

const FUNCTION_NAME_SHIM = "globalThis.__name ??= (target) => target;";

export interface RunTestOptions extends Omit<StepContext, "page"> {
  browser: Browser;
  modules: Map<string, LoadedModule>;
  prepareContext?: (context: BrowserContext) => Promise<void>;
  artifacts?: ArtifactOptions;
  storageStateDirectory?: string;
}

interface StepRunner {
  context: StepContext;
  blockedNavigations: string[];
}

function describeError(error: unknown): string {
  return stripVTControlCharacters(error instanceof Error ? error.message : String(error));
}

async function runStep(runner: StepRunner, planned: PlannedStep, index: number): Promise<ExecutedTestStep> {
  const kind = Object.keys(planned.action)[0] as StepKind;
  const record: ExecutedTestStep = { ...planned, index, kind, status: "passed", durationMs: 0 };
  const startedAt = performance.now();
  try {
    await performStep(runner.context, planned.action, record);
  } catch (error) {
    record.status = "failed";
    record.error = describeError(error);
    record.isSafetyViolation = error instanceof SafetyViolation;
  }
  if (runner.blockedNavigations.length > 0) {
    record.status = "failed";
    record.error = `navigation blocked: ${runner.blockedNavigations.join("; ")}`;
    record.isSafetyViolation = true;
  }
  record.durationMs = Math.round(performance.now() - startedAt);
  return record;
}

async function runSteps(runner: StepRunner, plan: PlannedStep[]): Promise<ExecutedTestStep[]> {
  const steps: ExecutedTestStep[] = [];
  let halted = false;
  for (const [index, planned] of plan.entries()) {
    if (halted) {
      const kind = Object.keys(planned.action)[0] as StepKind;
      steps.push({ ...planned, index, kind, status: "skipped", durationMs: 0 });
      continue;
    }
    const record = await runStep(runner, planned, index);
    halted = record.status === "failed";
    steps.push(record);
  }
  return steps;
}

function planSteps(loaded: LoadedTest, modules: Map<string, LoadedModule>, baseUrl: string): PlannedStep[] {
  const plan = expandTestSteps(loaded.test, modules, baseUrl);
  const templates = [...modules].flatMap(([name, entry]) => (entry.template ? [[name, { ...entry, module: entry.template }] as const] : []));
  if (!loaded.template || templates.length !== modules.size) {
    return plan;
  }
  const templatePlan = expandTestSteps(loaded.template, new Map(templates), baseUrl);
  return plan.map((planned, index) => ({ ...planned, template: templatePlan[index]?.action }));
}

export async function runTest(loaded: LoadedTest, options: RunTestOptions): Promise<ExecutedTest> {
  const { file, test } = loaded;
  const { browser, modules, prepareContext, artifacts, storageStateDirectory, ...settings } = options;
  let startUrl = settings.baseUrl;
  const failed = (error: unknown): ExecutedTest => ({
    name: test.name,
    file,
    status: "failed",
    startUrl,
    steps: [],
    error: describeError(error),
    isSafetyViolation: error instanceof SafetyViolation,
  });
  const blockedNavigations: string[] = [];

  let browserContext: BrowserContext | undefined;
  let recorder: AttemptRecorder | undefined;
  let page: Page | undefined;
  let result: ExecutedTest | undefined;
  try {
    startUrl = test.url ? new URL(test.url, settings.baseUrl).href : settings.baseUrl;
    const plan = planSteps(loaded, modules, settings.baseUrl);
    const storageState = test.authProfile
      ? await loadAuthProfileState({
          name: test.authProfile,
          directory: storageStateDirectory ?? resolveStorageStateDirectory(),
          allowedHosts: settings.allowedHosts,
        })
      : undefined;
    recorder = artifacts ? await startAttemptRecorder(artifacts) : undefined;
    browserContext = await browser.newContext({ ...recorder?.contextOptions, storageState });
    await recorder?.start(browserContext);
    await browserContext.addInitScript({ content: FUNCTION_NAME_SHIM });
    await prepareContext?.(browserContext);
    page = await browserContext.newPage();
    recorder?.trackPage(page);
    const isNavigationAllowed = buildNavigationAllowedCheck(settings.allowedHosts, settings.productionUrlPatterns);
    await installNavigationGuard(page, {
      isNavigationAllowed: (url) => {
        const decision = isNavigationAllowed(url);
        if (!decision.allowed) {
          blockedNavigations.push(decision.reason);
        }
        return decision;
      },
    });
    const context = { ...settings, allowDestructive: test.allowDestructive, baseUrl: startUrl, page };
    const steps = await runSteps({ context, blockedNavigations }, plan);
    const status = steps.every((step) => step.status === "passed") ? "passed" : "failed";
    const templates = { nameTemplate: loaded.template?.name, urlTemplate: loaded.template?.url };
    const isSafetyViolation = blockedNavigations.length > 0 || steps.some((step) => step.isSafetyViolation);
    const identity = { name: test.name, file, startUrl, baseUrl: settings.baseUrl, authProfile: test.authProfile };
    result = { ...identity, ...templates, status, steps, isSafetyViolation };
  } catch (error) {
    result = failed(error);
  } finally {
    if (browserContext && recorder) {
      const outcome = { context: browserContext, page, failed: result?.status !== "passed" };
      const saved = await recorder.finish(outcome);
      if (result) {
        Object.assign(result, saved);
      }
    } else {
      await browserContext?.close();
    }
  }
  return result;
}
