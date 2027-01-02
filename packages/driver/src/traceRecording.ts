import { chmod, mkdir, mkdtemp, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { BrowserContext } from "playwright";

export interface TraceRecordingRequest {
  destinationPath: string;
  onSaved?: () => Promise<void> | void;
}

export interface TraceRecording {
  stop: () => Promise<void>;
}

const OWNER_READ_WRITE = 0o600;

async function saveOwnerOnly(context: BrowserContext, destinationPath: string): Promise<void> {
  const stagingDirectory = await mkdtemp(join(dirname(destinationPath), ".trace-"));
  try {
    const stagedPath = join(stagingDirectory, "trace.zip");
    await context.tracing.stop({ path: stagedPath });
    await chmod(stagedPath, OWNER_READ_WRITE);
    await rename(stagedPath, destinationPath);
  } finally {
    await rm(stagingDirectory, { recursive: true, force: true });
  }
}

export async function startTraceRecording(context: BrowserContext, request: TraceRecordingRequest): Promise<TraceRecording> {
  await context.tracing.start({ screenshots: true, snapshots: true });
  return {
    stop: async () => {
      try {
        await mkdir(dirname(request.destinationPath), { recursive: true });
        await saveOwnerOnly(context, request.destinationPath);
        await request.onSaved?.();
      } catch (error) {
        console.warn(`trace recording failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    },
  };
}
