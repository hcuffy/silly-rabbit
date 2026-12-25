import { resolveConfinedFile, type ConfinedFile } from "@silly-rabbit/driver";
import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { enforceStepScreenshotStorageCap } from "./screenshotRetention.js";

export const DEFAULT_STEP_SCREENSHOT_MAX_PER_RUN = 100;
export const DEFAULT_STEP_SCREENSHOT_STORAGE_CAP_BYTES = 200 * 1024 * 1024;
export const STEP_SCREENSHOT_MAX_BYTES = 200 * 1024;

const STEP_DIRECTORY_NAME = "steps";
const RunIdSchema = z.string().uuid();
const StepIndexSchema = z.number().int().min(0);

export interface StepScreenshotKey {
  runId: string;
  stepIndex: number;
}

export interface StepScreenshotWrite extends StepScreenshotKey {
  image: Buffer;
  maxTotalBytes: number;
}

export function stepScreenshotDirectory(screenshotDirectory: string): string {
  return join(screenshotDirectory, STEP_DIRECTORY_NAME);
}

function stepScreenshotPath(screenshotDirectory: string, key: StepScreenshotKey): string {
  const runId = RunIdSchema.parse(key.runId).toLowerCase();
  return join(stepScreenshotDirectory(screenshotDirectory), `${runId}-${StepIndexSchema.parse(key.stepIndex)}.jpg`);
}

export async function saveStepScreenshot(screenshotDirectory: string, write: StepScreenshotWrite): Promise<boolean> {
  if (write.image.length === 0 || write.image.length > STEP_SCREENSHOT_MAX_BYTES) {
    return false;
  }
  try {
    const directory = stepScreenshotDirectory(screenshotDirectory);
    await mkdir(directory, { recursive: true });
    await writeFile(stepScreenshotPath(screenshotDirectory, write), write.image);
    await enforceStepScreenshotStorageCap(directory, write.maxTotalBytes);
    return (await resolveStepScreenshot(screenshotDirectory, write)) !== undefined;
  } catch (error) {
    console.warn("step screenshot not saved", error);
    return false;
  }
}

export function resolveStepScreenshot(screenshotDirectory: string, key: StepScreenshotKey): Promise<ConfinedFile | undefined> {
  return resolveConfinedFile(stepScreenshotDirectory(screenshotDirectory), stepScreenshotPath(screenshotDirectory, key));
}

export async function removeRunStepScreenshots(screenshotDirectory: string, runId: string): Promise<void> {
  const parsed = RunIdSchema.safeParse(runId);
  if (!parsed.success) {
    return;
  }
  const directory = stepScreenshotDirectory(screenshotDirectory);
  const prefix = `${parsed.data.toLowerCase()}-`;
  const names = await readdir(directory).catch(() => []);
  await Promise.all(names.filter((name) => name.startsWith(prefix)).map((name) => rm(join(directory, name), { force: true })));
}
