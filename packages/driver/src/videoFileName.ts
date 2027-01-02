export const VIDEO_FILE_EXTENSION = ".webm";

function toSafeStem(runId: string): string {
  return runId.replaceAll(/[^A-Za-z0-9_-]/g, "_");
}

export function toVideoFileName(runId: string): string {
  return `${toSafeStem(runId)}${VIDEO_FILE_EXTENSION}`;
}

export function toTraceFileName(runId: string): string {
  return `${toSafeStem(runId)}.zip`;
}
