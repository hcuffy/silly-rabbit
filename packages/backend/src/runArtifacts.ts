import { generateReproSpec, type LoginCreds, type ReproSetup } from "@silly-rabbit/driver";
import { deriveFingerprint, deriveScreenId, isSameState, redactSensitiveQueryValues, type CapturedObservation } from "@silly-rabbit/engine";
import type { Baseline, Finding, Run } from "@silly-rabbit/shared";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { BaselineRepo } from "./repos/baselineRepo.js";
import type { ReproTrail } from "./runExploration.js";
import { enforceScreenshotStorageCap } from "./screenshotRetention.js";

export const BASELINE_SCREENSHOT_PREFIX = "baseline-";

export interface ScreenInfo {
  observation: CapturedObservation;
  screenId: string;
  normalizedUrl: string;
  headingAnchor: string;
  setup?: ReproSetup;
}

export interface ScreenshotStorageOptions {
  screenshotDirectory: string;
  screenshotStorageCapBytes: number;
}

export interface ScreenSetupSource {
  run: Pick<Run, "targetBaseUrl">;
  login?: LoginCreds;
  loginState?: unknown;
  trail: ReproTrail;
}

export function buildScreens(observations: CapturedObservation[], source: ScreenSetupSource): ScreenInfo[] {
  const { run, login, loginState, trail } = source;
  return observations.map((observation, index) => ({
    observation,
    ...deriveScreenId(observation),
    setup: {
      baseUrl: redactSensitiveQueryValues(run.targetBaseUrl),
      login,
      usesStoredLogin: login === undefined && loginState !== undefined,
      steps: trail.steps.slice(0, trail.stepCounts[index] ?? 0),
    },
  }));
}

export async function loadRunBaselines(baselineRepo: BaselineRepo, screens: ScreenInfo[]): Promise<Baseline[]> {
  const [screenBaselines, pageBaselines] = await Promise.all([
    baselineRepo.getByScreenIds(screens.map((screen) => screen.screenId)),
    baselineRepo.getByPageIds(screens.map((screen) => deriveScreenId(screen.observation).pageId)),
  ]);
  return [...screenBaselines, ...pageBaselines];
}

export async function attachReproSpecs(findings: Finding[], screens: ScreenInfo[], reproSpecDirectory: string): Promise<Finding[]> {
  const screenById = new Map(screens.map((screen) => [screen.screenId, screen]));
  const result: Finding[] = [];

  for (const finding of findings) {
    if (finding.verdict !== "REGRESSION" || finding.status === "DISMISSED") {
      result.push(finding);
      continue;
    }
    const screen = screenById.get(finding.screenId);
    const url = screen?.observation.url;
    if (!url) {
      result.push(finding);
      continue;
    }

    await mkdir(reproSpecDirectory, { recursive: true });
    const reproSpecPath = join(reproSpecDirectory, `${finding.id}.spec.ts`);
    await writeFile(reproSpecPath, generateReproSpec({ finding, url: redactSensitiveQueryValues(url), setup: screen.setup }), "utf8");
    result.push({ ...finding, reproSpecPath });
  }

  return result;
}

function buildScreenshotBufferMap(screens: ScreenInfo[]): Map<string, Buffer> {
  return new Map(
    screens
      .filter((screen): screen is ScreenInfo & { observation: { screenshotBuffer: Buffer } } => Boolean(screen.observation.screenshotBuffer))
      .map((screen) => [screen.screenId, screen.observation.screenshotBuffer]),
  );
}

async function writeScreenshotFile(fileName: string, buffer: Buffer, storage: ScreenshotStorageOptions): Promise<string> {
  await mkdir(storage.screenshotDirectory, { recursive: true });
  const path = join(storage.screenshotDirectory, fileName);
  await writeFile(path, buffer);
  await enforceScreenshotStorageCap(storage.screenshotDirectory, storage.screenshotStorageCapBytes);
  return path;
}

export async function attachScreenshots(findings: Finding[], screens: ScreenInfo[], storage: ScreenshotStorageOptions): Promise<Finding[]> {
  const bufferByScreenId = buildScreenshotBufferMap(screens);
  if (bufferByScreenId.size === 0) {
    return findings;
  }

  const result: Finding[] = [];
  for (const finding of findings) {
    const buffer = bufferByScreenId.get(finding.screenId);
    if (!buffer || finding.status === "DISMISSED") {
      result.push(finding);
      continue;
    }
    const screenshotPath = await writeScreenshotFile(`${finding.id}.png`, buffer, storage);
    result.push({ ...finding, screenshotPath });
  }

  return result;
}

export async function attachBaselineScreenshots(
  baselines: Baseline[],
  screens: ScreenInfo[],
  storage: ScreenshotStorageOptions,
): Promise<Baseline[]> {
  const result: Baseline[] = [];
  for (const baseline of baselines) {
    const buffer = screens.find(
      (screen) => screen.screenId === baseline.screenId && isSameState(deriveFingerprint(screen.observation.ariaSnapshot), baseline),
    )?.observation.screenshotBuffer;
    if (!buffer) {
      result.push(baseline);
      continue;
    }
    const fileName = `${BASELINE_SCREENSHOT_PREFIX}${baseline.screenId}.png`;
    const baselineScreenshotPath = await writeScreenshotFile(fileName, buffer, storage);
    result.push({ ...baseline, baselineScreenshotPath });
  }

  return result;
}
