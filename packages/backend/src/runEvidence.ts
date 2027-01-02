import { startScrubbedTracing, startVideoRecording, stopPrivateTracing, type VideoRecording } from "@silly-rabbit/driver";
import { access } from "node:fs/promises";
import type { BrowserContext, BrowserContextOptions, Page } from "playwright";
import { DEFAULT_VIDEO_STORAGE_CAP_BYTES, runTracePath, runVideoPath } from "./runVideoStore.js";
import { enforceTraceStorageCap, enforceVideoStorageCap } from "./screenshotRetention.js";

export interface RunEvidenceDeps {
  videoDirectory?: string;
  videoStorageCapBytes?: number;
}

export interface RunEvidenceFiles {
  hasVideo: boolean;
  hasTrace: boolean;
}

export interface RunEvidence {
  contextOptions: Pick<BrowserContextOptions, "recordVideo">;
  trackPage: (page: Page) => void;
  startTrace: (context: BrowserContext) => Promise<void>;
  elapsedMs: () => number | undefined;
  finish: (context: BrowserContext | undefined) => Promise<RunEvidenceFiles>;
}

const isPresent = (path: string): Promise<boolean> =>
  access(path).then(
    () => true,
    () => false,
  );

export async function startRunEvidence(runId: string, deps: RunEvidenceDeps): Promise<RunEvidence> {
  const { videoDirectory, videoStorageCapBytes = DEFAULT_VIDEO_STORAGE_CAP_BYTES } = deps;
  let recording: VideoRecording | undefined;
  let isTracing = false;
  if (videoDirectory) {
    recording = await startVideoRecording({ destinationPath: runVideoPath(videoDirectory, runId) });
  }

  async function saveTrace(context: BrowserContext, directory: string): Promise<boolean> {
    const path = runTracePath(directory, runId);
    try {
      await stopPrivateTracing(context, path);
      await enforceTraceStorageCap(directory, videoStorageCapBytes);
      return await isPresent(path);
    } catch (error) {
      console.error("runEvidence: failed to save trace for run", runId, error);
      return false;
    }
  }

  return {
    contextOptions: recording?.contextOptions ?? {},
    trackPage: (page) => recording?.trackPage(page),
    startTrace: async (context) => {
      if (!videoDirectory) {
        return;
      }
      try {
        await startScrubbedTracing(context);
        isTracing = true;
      } catch (error) {
        console.error("runEvidence: failed to start trace for run", runId, error);
      }
    },
    elapsedMs: () => recording?.elapsedMs(),
    finish: async (context) => {
      if (!videoDirectory) {
        return { hasVideo: false, hasTrace: false };
      }
      const hasTrace = context !== undefined && isTracing && (await saveTrace(context, videoDirectory));
      await context?.close().catch(() => undefined);
      const saved = (await recording?.finalize()) ?? false;
      if (saved) {
        await enforceVideoStorageCap(videoDirectory, videoStorageCapBytes);
      }
      return { hasVideo: saved && (await isPresent(runVideoPath(videoDirectory, runId))), hasTrace };
    },
  };
}
