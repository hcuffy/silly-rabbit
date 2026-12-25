const HAVE_METADATA = 1;

function clampToDuration(video: HTMLVideoElement, seconds: number): number {
  const { duration } = video;
  return Number.isFinite(duration) && duration > 0 ? Math.min(seconds, duration) : seconds;
}

export function seekVideoToOffset(video: HTMLVideoElement, offsetMs: number): void {
  const targetSeconds = offsetMs / 1000;
  if (video.readyState >= HAVE_METADATA) {
    video.currentTime = clampToDuration(video, targetSeconds);
    return;
  }
  video.addEventListener(
    "loadedmetadata",
    () => {
      video.currentTime = clampToDuration(video, targetSeconds);
    },
    { once: true },
  );
  video.load();
}

const STEP_END_MARGIN_MS = 100;

export function resolveStepSeekOffsetMs(steps: readonly { videoOffsetMs?: number }[], offsetMs: number): number {
  const laterOffsets = steps.flatMap((step) => (step.videoOffsetMs !== undefined && step.videoOffsetMs > offsetMs ? [step.videoOffsetMs] : []));
  if (laterOffsets.length === 0) {
    return Number.MAX_SAFE_INTEGER;
  }
  return Math.max(offsetMs, Math.min(...laterOffsets) - STEP_END_MARGIN_MS);
}

export function findActiveStepIndex(steps: readonly { index: number; videoOffsetMs?: number }[], currentTimeSeconds: number): number | undefined {
  const currentMs = Math.round(currentTimeSeconds * 1000);
  let activeIndex: number | undefined;
  let activeOffsetMs = 0;
  for (const step of steps) {
    if (step.videoOffsetMs !== undefined && step.videoOffsetMs <= currentMs && step.videoOffsetMs >= activeOffsetMs) {
      activeIndex = step.index;
      activeOffsetMs = step.videoOffsetMs;
    }
  }
  return activeIndex;
}
