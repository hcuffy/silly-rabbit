import { buildNavigationAllowedCheck } from "@silly-rabbit/shared";
import type { Browser, BrowserContext } from "playwright";
import { stripVTControlCharacters } from "node:util";
import { installNavigationGuard } from "../navigationGuard.js";
import { expandTestSteps } from "./expandSteps.js";
import { performStep, type StepContext } from "./performStep.js";
import type { ExecutedTest, ExecutedTestStep, LoadedModule, LoadedTest, PlannedStep, StepKind } from "./types.js";

const FUNCTION_NAME_SHIM = "globalThis.__name ??= (target) => target;";

export interface RunTestOptions extends Omit<StepContext, "page"> {
  browser: Browser;
  modules: Map<string, LoadedModule>;
  prepareContext?: (context: BrowserContext) => Promise<void>;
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
  }
  if (runner.blockedNavigations.length > 0) {
    record.status = "failed";
    record.error = `navigation blocked: ${runner.blockedNavigations.join("; ")}`;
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
  const { browser, modules, prepareContext, ...settings } = options;
  let startUrl = settings.baseUrl;
  const failed = (error: unknown): ExecutedTest => ({
    name: test.name,
    file,
    status: "failed",
    startUrl,
    steps: [],
    error: describeError(error),
  });

  let browserContext: BrowserContext | undefined;
  try {
    startUrl = test.url ? new URL(test.url, settings.baseUrl).href : settings.baseUrl;
    const plan = planSteps(loaded, modules, settings.baseUrl);
    browserContext = await browser.newContext();
    await browserContext.addInitScript({ content: FUNCTION_NAME_SHIM });
    await prepareContext?.(browserContext);
    const page = await browserContext.newPage();
    const blockedNavigations: string[] = [];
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
    const steps = await runSteps({ context: { ...settings, baseUrl: startUrl, page }, blockedNavigations }, plan);
    const passed = steps.every((step) => step.status === "passed");
    const status = passed ? "passed" : "failed";
    const templates = { nameTemplate: loaded.template?.name, urlTemplate: loaded.template?.url };
    return { name: test.name, file, status, startUrl, baseUrl: settings.baseUrl, ...templates, steps };
  } catch (error) {
    return failed(error);
  } finally {
    await browserContext?.close();
  }
}
