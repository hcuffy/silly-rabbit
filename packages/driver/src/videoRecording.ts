import { mkdir, mkdtemp, rename, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { BrowserContext, BrowserContextOptions, Page } from "playwright";

export const VIDEO_SIZE = { width: 1280, height: 720 } as const;

export interface VideoRecordingRequest {
  destinationPath: string;
  onSaved?: () => Promise<void> | void;
}

export interface VideoRecording {
  contextOptions: Pick<BrowserContextOptions, "recordVideo">;
  trackPage: (page: Page) => void;
  elapsedMs: () => number | undefined;
  finalize: (options?: { shouldSave: boolean }) => Promise<boolean>;
}

export async function startVideoRecording(request: VideoRecordingRequest): Promise<VideoRecording> {
  const stagingDirectory = await mkdtemp(join(tmpdir(), "silly-rabbit-video-"));
  let trackedPage: Page | undefined;
  let recordingStartedAt: number | undefined;

  async function saveTrackedVideo(): Promise<boolean> {
    const video = trackedPage?.video();
    if (!video) {
      return false;
    }
    const partialPath = `${request.destinationPath}.partial`;
    try {
      await mkdir(dirname(request.destinationPath), { recursive: true });
      await video.saveAs(partialPath);
      const savedFile = await stat(partialPath);
      if (savedFile.size === 0) {
        await rm(partialPath, { force: true });
        return false;
      }
      await rename(partialPath, request.destinationPath);
      return true;
    } catch (error) {
      await rm(partialPath, { force: true });
      throw error;
    }
  }

  return {
    contextOptions: { recordVideo: { dir: stagingDirectory, size: VIDEO_SIZE } },
    trackPage: (page) => {
      trackedPage = page;
      recordingStartedAt = Date.now();
    },
    elapsedMs: () => (recordingStartedAt === undefined ? undefined : Math.max(0, Math.round(Date.now() - recordingStartedAt))),
    finalize: async ({ shouldSave } = { shouldSave: true }) => {
      try {
        const saved = shouldSave && (await saveTrackedVideo().catch(() => false));
        if (saved) {
          await request.onSaved?.();
        }
        return saved;
      } finally {
        await rm(stagingDirectory, { recursive: true, force: true });
      }
    },
  };
}

export async function closeContextAndFinalizeVideo(context: BrowserContext, recording: VideoRecording | undefined): Promise<void> {
  try {
    await context.close();
  } finally {
    await recording?.finalize();
  }
}
