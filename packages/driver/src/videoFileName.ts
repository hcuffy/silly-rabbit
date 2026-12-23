export const VIDEO_FILE_EXTENSION = ".webm";

export function toVideoFileName(runId: string): string {
  const safeStem = runId.replaceAll(/[^A-Za-z0-9_-]/g, "_");
  return `${safeStem}${VIDEO_FILE_EXTENSION}`;
}
