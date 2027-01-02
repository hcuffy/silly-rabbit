import { findingRunIds, type Finding } from "@silly-rabbit/shared";
import { rm, unlink } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { BASELINE_SCREENSHOT_PREFIX } from "./runArtifacts.js";
import { InvalidRunTraceIdError, runTracePath } from "./runTraceStore.js";
import { InvalidRunVideoIdError, runVideoPath } from "./runVideoStore.js";
import { removeRunStepScreenshots } from "./stepScreenshotStore.js";
import type { FindingRepo } from "./repos/findingRepo.js";
import type { RunRepo } from "./repos/runRepo.js";
import type { SessionRecordingRepo } from "./repos/sessionRecordingRepo.js";
import type { SessionReplayRunRepo } from "./repos/sessionReplayRunRepo.js";
import type { TestRunRepo } from "./repos/testRunRepo.js";

async function unlinkIfPresent(path: string | undefined): Promise<void> {
  if (!path) {
    return;
  }
  try {
    await unlink(path);
  } catch {
    /* empty */
  }
}

async function unlinkFindingFiles(finding: { screenshotPath?: string; beforeScreenshotPath?: string; reproSpecPath?: string }): Promise<void> {
  const { screenshotPath, beforeScreenshotPath, reproSpecPath } = finding;
  const isSharedBaseline = beforeScreenshotPath !== undefined && basename(beforeScreenshotPath).startsWith(BASELINE_SCREENSHOT_PREFIX);
  await Promise.all([
    unlinkIfPresent(screenshotPath),
    unlinkIfPresent(isSharedBaseline ? undefined : beforeScreenshotPath),
    unlinkIfPresent(reproSpecPath),
  ]);
}

async function findExclusiveFindings(runIds: string[], findingRepo: FindingRepo): Promise<Finding[]> {
  const findings = await findingRepo.findByRunIds(runIds);
  const deleted = new Set(runIds);
  return findings.filter((finding) => findingRunIds(finding).every((runId) => deleted.has(runId)));
}

async function releaseFindings(runIds: string[], findingRepo: FindingRepo): Promise<number> {
  const orphaned = await findingRepo.releaseRuns(runIds);
  await Promise.all(orphaned.map(unlinkFindingFiles));
  return orphaned.length;
}

async function unlinkRunVideo(videoDirectory: string | undefined, runId: string): Promise<void> {
  if (!videoDirectory) {
    return;
  }
  try {
    await unlinkIfPresent(runVideoPath(videoDirectory, runId));
  } catch (error) {
    if (!(error instanceof InvalidRunVideoIdError)) {
      throw error;
    }
  }
}

async function unlinkRunTrace(traceDirectory: string | undefined, runId: string): Promise<void> {
  if (!traceDirectory) {
    return;
  }
  try {
    await unlinkIfPresent(runTracePath(traceDirectory, runId));
  } catch (error) {
    if (!(error instanceof InvalidRunTraceIdError)) {
      throw error;
    }
  }
}

export interface RunCascadeDeps {
  runRepo: RunRepo;
  videoDirectory?: string;
  traceDirectory?: string;
  screenshotDirectory?: string;
  testRunRepo: TestRunRepo;
  findingRepo: FindingRepo;
}

export interface RunCascadeResult {
  deletedFindings: number;
  deletedTestRun: boolean;
}

export interface RunCascadePreview {
  findingCount: number;
  findingsWithScreenshots: number;
  hasTestRun: boolean;
}

export async function previewRunCascade(runId: string, deps: RunCascadeDeps): Promise<RunCascadePreview> {
  const findings = await findExclusiveFindings([runId], deps.findingRepo);
  const testRun = await deps.testRunRepo.getByRunId(runId);
  return {
    findingCount: findings.length,
    findingsWithScreenshots: findings.filter((finding) => finding.screenshotPath !== undefined || finding.beforeScreenshotPath !== undefined).length,
    hasTestRun: testRun !== null,
  };
}

const inFlightRunDeletes = new Map<string, Promise<RunCascadeResult>>();

export function deleteRunCascade(runId: string, deps: RunCascadeDeps): Promise<RunCascadeResult> {
  const existingJob = inFlightRunDeletes.get(runId);
  if (existingJob) {
    return existingJob;
  }

  const job = performRunCascadeDelete(runId, deps);
  inFlightRunDeletes.set(runId, job);
  job.finally(() => inFlightRunDeletes.delete(runId)).catch(() => {});
  return job;
}

async function performRunCascadeDelete(runId: string, deps: RunCascadeDeps): Promise<RunCascadeResult> {
  const deletedFindings = await releaseFindings([runId], deps.findingRepo);

  const testRun = await deps.testRunRepo.getByRunId(runId);
  if (testRun) {
    await deps.testRunRepo.delete(testRun.id);
  }

  await deps.runRepo.delete(runId);
  await unlinkRunVideo(deps.videoDirectory, runId);
  await unlinkRunTrace(deps.traceDirectory, runId);
  if (deps.screenshotDirectory) {
    await removeRunStepScreenshots(deps.screenshotDirectory, runId);
  }

  return { deletedFindings, deletedTestRun: testRun !== null };
}

export interface SessionReplayRunCascadeDeps {
  sessionReplayRunRepo: SessionReplayRunRepo;
  findingRepo: FindingRepo;
}

export interface SessionReplayRunCascadeResult {
  deletedFindings: number;
}

export interface SessionReplayRunCascadePreview {
  findingCount: number;
  findingsWithScreenshots: number;
}

export async function previewSessionReplayRunCascade(
  sessionReplayRunId: string,
  deps: SessionReplayRunCascadeDeps,
): Promise<SessionReplayRunCascadePreview> {
  const findings = await findExclusiveFindings([sessionReplayRunId], deps.findingRepo);
  return {
    findingCount: findings.length,
    findingsWithScreenshots: findings.filter((finding) => finding.screenshotPath !== undefined || finding.beforeScreenshotPath !== undefined).length,
  };
}

const inFlightSessionReplayRunDeletes = new Map<string, Promise<SessionReplayRunCascadeResult>>();

export function deleteSessionReplayRunCascade(sessionReplayRunId: string, deps: SessionReplayRunCascadeDeps): Promise<SessionReplayRunCascadeResult> {
  const existingJob = inFlightSessionReplayRunDeletes.get(sessionReplayRunId);
  if (existingJob) {
    return existingJob;
  }

  const job = performSessionReplayRunCascadeDelete(sessionReplayRunId, deps);
  inFlightSessionReplayRunDeletes.set(sessionReplayRunId, job);
  job.finally(() => inFlightSessionReplayRunDeletes.delete(sessionReplayRunId)).catch(() => {});
  return job;
}

async function performSessionReplayRunCascadeDelete(
  sessionReplayRunId: string,
  deps: SessionReplayRunCascadeDeps,
): Promise<SessionReplayRunCascadeResult> {
  const deletedFindings = await releaseFindings([sessionReplayRunId], deps.findingRepo);
  await deps.sessionReplayRunRepo.delete(sessionReplayRunId);

  return { deletedFindings };
}

const DEFAULT_SESSION_CAPTURE_DIRECTORIES = ["./session-captures", "../driver/session-captures"];

export interface SessionRecordingCascadeDeps extends SessionReplayRunCascadeDeps {
  sessionRecordingRepo: SessionRecordingRepo;
  sessionCaptureDirectory?: string;
}

async function removeSessionCaptures(sessionId: string, deps: SessionRecordingCascadeDeps): Promise<void> {
  if (sessionId !== basename(sessionId) || sessionId === "." || sessionId === "..") {
    return;
  }
  const recording = await deps.sessionRecordingRepo.get(sessionId);
  const recordedDirectories = (recording?.networkCaptures ?? [])
    .map((capture) => dirname(capture.bodyPath))
    .filter((directory) => basename(directory) === sessionId);
  const configuredDirectories = deps.sessionCaptureDirectory ? [deps.sessionCaptureDirectory] : DEFAULT_SESSION_CAPTURE_DIRECTORIES;
  const directories = new Set([...recordedDirectories, ...configuredDirectories.map((directory) => join(directory, sessionId))]);
  await Promise.all([...directories].map((directory) => rm(directory, { recursive: true, force: true })));
}

export interface SessionRecordingCascadeResult {
  deletedSessionReplayRuns: number;
  deletedFindings: number;
}

export interface SessionRecordingCascadePreview {
  sessionReplayRunCount: number;
  findingCount: number;
}

export async function previewSessionRecordingCascade(sessionId: string, deps: SessionRecordingCascadeDeps): Promise<SessionRecordingCascadePreview> {
  const replayRuns = await deps.sessionReplayRunRepo.findBySessionId(sessionId);
  const replayRunIds = replayRuns.map((run) => run.id);
  const findings = await findExclusiveFindings(replayRunIds, deps.findingRepo);
  return {
    sessionReplayRunCount: replayRuns.length,
    findingCount: findings.length,
  };
}

const inFlightSessionRecordingDeletes = new Map<string, Promise<SessionRecordingCascadeResult>>();

export function deleteSessionRecordingCascade(sessionId: string, deps: SessionRecordingCascadeDeps): Promise<SessionRecordingCascadeResult> {
  const existingJob = inFlightSessionRecordingDeletes.get(sessionId);
  if (existingJob) {
    return existingJob;
  }

  const job = performSessionRecordingCascadeDelete(sessionId, deps);
  inFlightSessionRecordingDeletes.set(sessionId, job);
  job.finally(() => inFlightSessionRecordingDeletes.delete(sessionId)).catch(() => {});
  return job;
}

async function performSessionRecordingCascadeDelete(sessionId: string, deps: SessionRecordingCascadeDeps): Promise<SessionRecordingCascadeResult> {
  const replayRuns = await deps.sessionReplayRunRepo.findBySessionId(sessionId);
  const replayRunIds = replayRuns.map((run) => run.id);

  const deletedFindings = await releaseFindings(replayRunIds, deps.findingRepo);
  await deps.sessionReplayRunRepo.deleteByIds(replayRunIds);
  await removeSessionCaptures(sessionId, deps);
  await deps.sessionRecordingRepo.delete(sessionId);

  return {
    deletedSessionReplayRuns: replayRuns.length,
    deletedFindings,
  };
}

export async function deleteFinding(
  finding: { id: string; screenshotPath?: string; beforeScreenshotPath?: string; reproSpecPath?: string },
  findingRepo: FindingRepo,
): Promise<void> {
  await unlinkFindingFiles(finding);
  await findingRepo.hardDelete(finding.id);
}
