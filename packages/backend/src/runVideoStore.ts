import { resolveConfinedFile, type ConfinedFile } from "@silly-rabbit/driver";
import { join } from "node:path";
import { z } from "zod";

const RunIdSchema = z.string().uuid();
const VIDEO_FILE_EXTENSION = ".webm";
const TRACE_FILE_EXTENSION = ".trace.zip";
export const DEFAULT_VIDEO_STORAGE_CAP_BYTES = 2048 * 1024 * 1024;

export class InvalidRunVideoIdError extends Error {}

export type ConfinedRunVideo = ConfinedFile;

function runFilePath(videoDirectory: string, runId: string, extension: string): string {
  const parsed = RunIdSchema.safeParse(runId);
  if (!parsed.success) {
    throw new InvalidRunVideoIdError("run id must be a UUID");
  }
  return join(videoDirectory, `${parsed.data.toLowerCase()}${extension}`);
}

export function runVideoPath(videoDirectory: string, runId: string): string {
  return runFilePath(videoDirectory, runId, VIDEO_FILE_EXTENSION);
}

export function runTracePath(videoDirectory: string, runId: string): string {
  return runFilePath(videoDirectory, runId, TRACE_FILE_EXTENSION);
}

export async function resolveConfinedRunVideo(videoDirectory: string, runId: string): Promise<ConfinedRunVideo | undefined> {
  return resolveConfinedFile(videoDirectory, runVideoPath(videoDirectory, runId));
}

export async function resolveConfinedRunTrace(videoDirectory: string, runId: string): Promise<ConfinedFile | undefined> {
  return resolveConfinedFile(videoDirectory, runTracePath(videoDirectory, runId));
}
