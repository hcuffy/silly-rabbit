import { redactSensitiveQueryValues, type CapturedObservation } from "@silly-rabbit/engine";
import type { VideoRecordingRequest } from "@silly-rabbit/driver";
import type { BlockedActionRecord, Run, RunStep } from "@silly-rabbit/shared";
import type { RunRepo } from "./repos/runRepo.js";
import { runVideoPath } from "./runVideoStore.js";

export interface RunRecordingDeps {
  runRepo: RunRepo;
  videoDirectory?: string;
}

export interface RunStepContext {
  blockedActions?: readonly BlockedActionRecord[];
  videoOffsetMs?: number;
}

export function buildRunStep(observation: CapturedObservation, index: number, context: RunStepContext = {}): RunStep {
  const { blockedActions = [], videoOffsetMs } = context;
  return {
    index,
    url: redactSensitiveQueryValues(observation.url),
    title: observation.documentTitle,
    observedAt: new Date(),
    consoleErrorCount: observation.consoleErrors?.length ?? 0,
    httpErrorCount: observation.httpErrors?.length ?? 0,
    ...(blockedActions.length > 0 ? { blockedActions: [...blockedActions] } : {}),
    ...(videoOffsetMs === undefined ? {} : { videoOffsetMs }),
  };
}

export function buildRunVideoRequest(run: Run, deps: RunRecordingDeps, recordVideo: boolean | undefined): VideoRecordingRequest | undefined {
  if (!deps.videoDirectory || recordVideo === false) {
    return undefined;
  }
  return {
    destinationPath: runVideoPath(deps.videoDirectory, run.id),
    onSaved: () => deps.runRepo.updateStatus(run.id, { hasVideo: true }),
  };
}
