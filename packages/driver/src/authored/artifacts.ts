import { access, mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { BrowserContext, BrowserContextOptions, Page } from "playwright";
import { startVideoRecording } from "../videoRecording.js";

export const ARTIFACT_MODES = ["off", "on-failure", "always"] as const;

export type ArtifactMode = (typeof ARTIFACT_MODES)[number];

export interface ArtifactOptions {
  directory: string;
  trace: ArtifactMode;
  video: ArtifactMode;
}

export interface AttemptOutcome {
  context: BrowserContext;
  page?: Page;
  failed: boolean;
}

export interface AttemptArtifacts {
  artifacts: string[];
  warnings: string[];
}

export interface AttemptRecorder {
  contextOptions: Pick<BrowserContextOptions, "recordVideo">;
  start: (context: BrowserContext) => Promise<void>;
  trackPage: (page: Page) => void;
  finish: (outcome: AttemptOutcome) => Promise<AttemptArtifacts>;
}

const SCREENSHOT_TIMEOUT_MS = 5000;

function shouldKeep(mode: ArtifactMode, failed: boolean): boolean {
  return mode === "always" || (mode === "on-failure" && failed);
}

async function existing(paths: string[]): Promise<string[]> {
  const found = await Promise.all(
    paths.map((path) =>
      access(path).then(
        () => path,
        () => undefined,
      ),
    ),
  );
  return found.filter((path) => path !== undefined);
}

export async function startAttemptRecorder(options: ArtifactOptions): Promise<AttemptRecorder> {
  const { directory, trace, video } = options;
  const screenshotPath = join(directory, "failure.png");
  const tracePath = join(directory, "trace.zip");
  const videoPath = join(directory, "video.webm");
  const recording = video === "off" ? undefined : await startVideoRecording({ destinationPath: videoPath });

  return {
    contextOptions: recording?.contextOptions ?? {},
    start: async (context) => {
      if (trace !== "off") {
        await context.tracing.start({ screenshots: true, snapshots: true });
      }
    },
    trackPage: (page) => recording?.trackPage(page),
    finish: async ({ context, page, failed }) => {
      const warnings: string[] = [];
      const save = async (label: string, write: () => Promise<unknown>): Promise<void> => {
        try {
          await mkdir(directory, { recursive: true, mode: 0o700 });
          await write();
        } catch (error) {
          warnings.push(`could not save ${label} to ${directory}: ${String(error).split("\n")[0]}`);
        }
      };
      const keepVideo = shouldKeep(video, failed);
      try {
        if (failed && page) {
          await save("screenshot", () => page.screenshot({ path: screenshotPath, timeout: SCREENSHOT_TIMEOUT_MS }));
        }
        if (shouldKeep(trace, failed)) {
          await save("trace", () => context.tracing.stop({ path: tracePath }));
        }
      } finally {
        await context.close();
        const isVideoSaved = await recording?.finalize({ shouldSave: keepVideo });
        if (keepVideo && page && isVideoSaved === false) {
          warnings.push(`could not save video to ${directory}`);
        }
      }
      return { artifacts: await existing([screenshotPath, tracePath, videoPath]), warnings };
    },
  };
}
