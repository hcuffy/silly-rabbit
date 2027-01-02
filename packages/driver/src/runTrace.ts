import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import type { BrowserContext } from "playwright";

const VIDEO_EXTENSION = /\.webm$/i;

export type StopRunTrace = () => Promise<void>;

export function tracePathForVideo(videoPath: string): string | undefined {
  return VIDEO_EXTENSION.test(videoPath) ? videoPath.replace(VIDEO_EXTENSION, ".trace.zip") : undefined;
}

function warnTraceFailure(error: unknown): void {
  console.warn(`Run trace not saved: ${error instanceof Error ? error.message : String(error)}`);
}

export async function startRunTrace(context: BrowserContext, videoPath: string | undefined): Promise<StopRunTrace> {
  const path = videoPath ? tracePathForVideo(videoPath) : undefined;
  const skipped: StopRunTrace = async () => {};
  if (!path) {
    return skipped;
  }
  try {
    await context.tracing.start({ screenshots: true, snapshots: true });
  } catch (error) {
    warnTraceFailure(error);
    return skipped;
  }
  return async () => {
    try {
      await mkdir(dirname(path), { recursive: true });
      await context.tracing.stop({ path });
    } catch (error) {
      warnTraceFailure(error);
    }
  };
}
