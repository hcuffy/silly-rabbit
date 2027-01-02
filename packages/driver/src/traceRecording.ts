import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import type { BrowserContext } from "playwright";

export interface TraceRecordingRequest {
  destinationPath: string;
  onSaved?: () => Promise<void> | void;
}

export interface TraceRecording {
  stop: () => Promise<void>;
}

export async function startTraceRecording(context: BrowserContext, request: TraceRecordingRequest): Promise<TraceRecording> {
  await context.tracing.start({ screenshots: true, snapshots: true });
  return {
    stop: async () => {
      try {
        await mkdir(dirname(request.destinationPath), { recursive: true });
        await context.tracing.stop({ path: request.destinationPath });
        await request.onSaved?.();
      } catch (error) {
        console.warn(`trace recording failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    },
  };
}
