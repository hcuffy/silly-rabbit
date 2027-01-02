import { redactSensitiveQueryValues, type CapturedObservation } from "@silly-rabbit/engine";
import type { VideoRecordingRequest } from "@silly-rabbit/driver";
import type { BlockedActionRecord, Run, RunStep } from "@silly-rabbit/shared";
import { access } from "node:fs/promises";
import type { RunRepo } from "./repos/runRepo.js";
import { enforceTraceStorageCap, enforceVideoStorageCap } from "./screenshotRetention.js";
import { DEFAULT_VIDEO_STORAGE_CAP_BYTES, runVideoPath } from "./runVideoStore.js";

export interface RunRecordingDeps {
  runRepo: RunRepo;
  videoDirectory?: string;
  videoStorageCapBytes?: number;
  stepScreenshotMaxPerRun?: number;
  stepScreenshotStorageCapBytes?: number;
}

export interface RunStepContext {
  blockedActions?: readonly BlockedActionRecord[];
  videoOffsetMs?: number;
  hasScreenshot?: boolean;
}

export function buildRunStep(observation: CapturedObservation, index: number, context: RunStepContext = {}): RunStep {
  const { blockedActions = [], videoOffsetMs, hasScreenshot } = context;
  return {
    index,
    url: redactSensitiveQueryValues(observation.url),
    title: observation.documentTitle,
    observedAt: new Date(),
    consoleErrorCount: observation.consoleErrors?.length ?? 0,
    httpErrorCount: observation.httpErrors?.length ?? 0,
    ...(blockedActions.length > 0 ? { blockedActions: [...blockedActions] } : {}),
    ...(videoOffsetMs === undefined ? {} : { videoOffsetMs }),
    ...(hasScreenshot ? { hasScreenshot } : {}),
    ...(observation.flaky ? { flaky: true } : {}),
  };
}

export function buildRunVideoRequest(run: Run, deps: RunRecordingDeps, recordVideo: boolean | undefined): VideoRecordingRequest | undefined {
  const { videoDirectory, videoStorageCapBytes = DEFAULT_VIDEO_STORAGE_CAP_BYTES } = deps;
  if (!videoDirectory || recordVideo === false) {
    return undefined;
  }
  const destinationPath = runVideoPath(videoDirectory, run.id);
  return {
    destinationPath,
    onSaved: async () => {
      await enforceVideoStorageCap(videoDirectory, videoStorageCapBytes);
      await enforceTraceStorageCap(videoDirectory, videoStorageCapBytes);
      const retained = await access(destinationPath).then(
        () => true,
        () => false,
      );
      if (retained) {
        await deps.runRepo.updateStatus(run.id, { hasVideo: true });
      }
    },
  };
}
