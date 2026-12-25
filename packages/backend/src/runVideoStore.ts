import { resolveConfinedVideoFile, type ConfinedVideoFile } from "@silly-rabbit/driver";
import { join } from "node:path";
import { z } from "zod";

const RunIdSchema = z.string().uuid();
const VIDEO_FILE_EXTENSION = ".webm";
export const DEFAULT_VIDEO_STORAGE_CAP_BYTES = 2048 * 1024 * 1024;

export class InvalidRunVideoIdError extends Error {}

export type ConfinedRunVideo = ConfinedVideoFile;

export function runVideoPath(videoDirectory: string, runId: string): string {
  const parsed = RunIdSchema.safeParse(runId);
  if (!parsed.success) {
    throw new InvalidRunVideoIdError("run id must be a UUID");
  }
  return join(videoDirectory, `${parsed.data.toLowerCase()}${VIDEO_FILE_EXTENSION}`);
}

export async function resolveConfinedRunVideo(videoDirectory: string, runId: string): Promise<ConfinedRunVideo | undefined> {
  return resolveConfinedVideoFile(videoDirectory, runVideoPath(videoDirectory, runId));
}
