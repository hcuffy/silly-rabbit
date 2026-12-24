import { readFile, realpath, stat } from "node:fs/promises";
import { sep } from "node:path";
import type { JudgeVideoAttachment } from "@silly-rabbit/engine";
import { JUDGE_VIDEO_MEDIA_TYPE } from "@silly-rabbit/engine";

export interface ConfinedVideoFile {
  path: string;
  sizeBytes: number;
}

export interface JudgeVideoLoadRequest {
  directory: string;
  candidatePath: string;
  maxBytes: number;
}

export async function resolveConfinedVideoFile(directory: string, candidatePath: string): Promise<ConfinedVideoFile | undefined> {
  const [realDirectory, realFile] = await Promise.all([realpath(directory), realpath(candidatePath)]).catch(() => [undefined, undefined]);
  if (realDirectory === undefined || realFile === undefined || !realFile.startsWith(`${realDirectory}${sep}`)) {
    return undefined;
  }
  const fileStats = await stat(realFile).catch(() => undefined);
  return fileStats?.isFile() && fileStats.size > 0 ? { path: realFile, sizeBytes: fileStats.size } : undefined;
}

export async function loadJudgeVideoAttachment(request: JudgeVideoLoadRequest): Promise<JudgeVideoAttachment> {
  const confined = await resolveConfinedVideoFile(request.directory, request.candidatePath);
  if (!confined) {
    return { kind: "unavailable", reason: "no_video" };
  }
  if (confined.sizeBytes > request.maxBytes) {
    return { kind: "unavailable", reason: "video_over_cap" };
  }
  const contents = await readFile(confined.path).catch(() => undefined);
  if (!contents || contents.length === 0) {
    return { kind: "unavailable", reason: "video_unreadable" };
  }
  if (contents.length > request.maxBytes) {
    return { kind: "unavailable", reason: "video_over_cap" };
  }
  return {
    kind: "available",
    video: { mediaType: JUDGE_VIDEO_MEDIA_TYPE, base64Data: contents.toString("base64"), sizeBytes: contents.length },
  };
}
