import { readdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";

interface RetainedFileInfo {
  path: string;
  size: number;
  mtimeMs: number;
}

async function statIfPresent(path: string): Promise<RetainedFileInfo | undefined> {
  try {
    const info = await stat(path);
    return { path, size: info.size, mtimeMs: info.mtimeMs };
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return undefined;
    }
    throw error;
  }
}

async function listRetainedFiles(directory: string, extension: string): Promise<RetainedFileInfo[]> {
  const entries = await readdir(directory).catch(() => []);
  const infos = await Promise.all(entries.filter((name) => name.endsWith(extension)).map((name) => statIfPresent(join(directory, name))));
  return infos.filter((info) => info !== undefined);
}

interface StorageCap {
  extension: string;
  maxTotalBytes: number;
}

async function enforceStorageCap(directory: string, cap: StorageCap): Promise<void> {
  const files = await listRetainedFiles(directory, cap.extension);
  files.sort((a, b) => a.mtimeMs - b.mtimeMs);

  let totalBytes = files.reduce((sum, file) => sum + file.size, 0);
  for (const file of files) {
    if (totalBytes <= cap.maxTotalBytes) {
      break;
    }
    await rm(file.path, { force: true });
    totalBytes -= file.size;
  }
}

export async function enforceScreenshotStorageCap(screenshotDirectory: string, maxTotalBytes: number): Promise<void> {
  await enforceStorageCap(screenshotDirectory, { extension: ".png", maxTotalBytes });
}

export async function enforceStepScreenshotStorageCap(stepDirectory: string, maxTotalBytes: number): Promise<void> {
  await enforceStorageCap(stepDirectory, { extension: ".jpg", maxTotalBytes });
}

export async function enforceVideoStorageCap(videoDirectory: string, maxTotalBytes: number): Promise<void> {
  await enforceStorageCap(videoDirectory, { extension: ".webm", maxTotalBytes });
}

export async function enforceTraceStorageCap(videoDirectory: string, maxTotalBytes: number): Promise<void> {
  await enforceStorageCap(videoDirectory, { extension: ".trace.zip", maxTotalBytes });
}
