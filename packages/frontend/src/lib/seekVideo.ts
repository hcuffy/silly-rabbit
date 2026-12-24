const HAVE_METADATA = 1;

export function seekVideoToOffset(video: HTMLVideoElement, offsetMs: number): void {
  const targetSeconds = offsetMs / 1000;
  if (video.readyState >= HAVE_METADATA) {
    video.currentTime = targetSeconds;
    return;
  }
  video.addEventListener(
    "loadedmetadata",
    () => {
      video.currentTime = targetSeconds;
    },
    { once: true },
  );
  video.load();
}

export function findActiveStepIndex(steps: readonly { index: number; videoOffsetMs?: number }[], currentTimeSeconds: number): number | undefined {
  const currentMs = Math.round(currentTimeSeconds * 1000);
  let activeIndex: number | undefined;
  for (const step of steps) {
    if (step.videoOffsetMs !== undefined && step.videoOffsetMs <= currentMs) {
      activeIndex = step.index;
    }
  }
  return activeIndex;
}
