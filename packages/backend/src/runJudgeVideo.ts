import { loadJudgeVideoAttachment } from "@silly-rabbit/driver";
import type { JudgeVideoSource } from "@silly-rabbit/engine";
import { DEFAULT_JUDGE_VIDEO_MAX_BYTES, type Run } from "@silly-rabbit/shared";
import type { RunRepo } from "./repos/runRepo.js";
import { runVideoPath } from "./runVideoStore.js";

export interface RunJudgeVideoDeps {
  runRepo: RunRepo;
  videoDirectory?: string;
  judgeVideoMaxBytes?: number;
}

export function buildRunJudgeVideoSource(run: Pick<Run, "id">, deps: RunJudgeVideoDeps): JudgeVideoSource {
  const { videoDirectory } = deps;
  if (!videoDirectory) {
    return { kind: "unavailable", reason: "no_video" };
  }
  return async () => {
    const stored = await deps.runRepo.get(run.id);
    if (!stored?.hasVideo) {
      return { kind: "unavailable", reason: "no_video" };
    }
    return loadJudgeVideoAttachment({
      directory: videoDirectory,
      candidatePath: runVideoPath(videoDirectory, run.id),
      maxBytes: deps.judgeVideoMaxBytes ?? DEFAULT_JUDGE_VIDEO_MAX_BYTES,
    });
  };
}
