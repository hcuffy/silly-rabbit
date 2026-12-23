import { realpath, stat } from "node:fs/promises";
import { join, sep } from "node:path";
import { z } from "zod";

const RunIdSchema = z.string().uuid();
const VIDEO_FILE_EXTENSION = ".webm";

export class InvalidRunVideoIdError extends Error {}

export function runVideoPath(videoDirectory: string, runId: string): string {
  const parsed = RunIdSchema.safeParse(runId);
  if (!parsed.success) {
    throw new InvalidRunVideoIdError("run id must be a UUID");
  }
  return join(videoDirectory, `${parsed.data.toLowerCase()}${VIDEO_FILE_EXTENSION}`);
}

export interface ConfinedRunVideo {
  path: string;
  sizeBytes: number;
}

export async function resolveConfinedRunVideo(videoDirectory: string, runId: string): Promise<ConfinedRunVideo | undefined> {
  const candidate = runVideoPath(videoDirectory, runId);
  const [realDirectory, realFile] = await Promise.all([realpath(videoDirectory), realpath(candidate)]).catch(() => [undefined, undefined]);
  if (realDirectory === undefined || realFile === undefined || !realFile.startsWith(`${realDirectory}${sep}`)) {
    return undefined;
  }
  const fileStats = await stat(realFile);
  return fileStats.isFile() && fileStats.size > 0 ? { path: realFile, sizeBytes: fileStats.size } : undefined;
}
