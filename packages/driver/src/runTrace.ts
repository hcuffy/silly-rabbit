import { chmod, mkdir, mkdtemp, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { BrowserContext, Frame } from "playwright";

const VIDEO_EXTENSION = /\.webm$/i;
const DIRECTORY_MODE = 0o700;
const FILE_MODE = 0o600;

export type StopRunTrace = () => Promise<void>;

export function tracePathForVideo(videoPath: string): string | undefined {
  return VIDEO_EXTENSION.test(videoPath) ? videoPath.replace(VIDEO_EXTENSION, ".trace.zip") : undefined;
}

function clearPasswordInputs(secret: string | undefined): boolean {
  const roots: (Document | ShadowRoot)[] = [document];
  let isSecretLeft = false;
  for (const root of roots) {
    for (const element of root.querySelectorAll("*")) {
      if (element.shadowRoot) {
        roots.push(element.shadowRoot);
      }
      if (!(element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement)) {
        continue;
      }
      const isPasswordField = element.type === "password" || (element.getAttribute("autocomplete") ?? "").includes("password");
      const holdsSecret = secret !== undefined && (element.value === secret || element.getAttribute("value") === secret);
      if (!isPasswordField && !holdsSecret) {
        continue;
      }
      const prototype = element instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
      Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(element, "");
      element.removeAttribute("value");
      element.dispatchEvent(new Event("input", { bubbles: true }));
      element.dispatchEvent(new Event("change", { bubbles: true }));
      isSecretLeft ||= secret !== undefined && element.value === secret;
    }
  }
  return isSecretLeft;
}

async function scrubFrame(frame: Frame, secret: string | undefined): Promise<void> {
  if (frame.url() === "") {
    return;
  }
  const isSecretLeft = await frame.evaluate(clearPasswordInputs, secret).catch((error: unknown) => {
    if (frame.isDetached()) {
      return false;
    }
    throw error;
  });
  if (isSecretLeft) {
    throw new Error("the page kept the password in a form field");
  }
}

export async function startScrubbedTracing(context: BrowserContext, secret?: string): Promise<void> {
  for (const frame of context.pages().flatMap((page) => page.frames())) {
    await scrubFrame(frame, secret);
  }
  await context.tracing.start({ screenshots: true, snapshots: true });
}

export async function stopPrivateTracing(context: BrowserContext, path: string): Promise<void> {
  const directory = dirname(path);
  await mkdir(directory, { recursive: true, mode: DIRECTORY_MODE });
  await chmod(directory, DIRECTORY_MODE);
  const stagingDirectory = await mkdtemp(join(directory, ".trace-"));
  try {
    const stagedPath = join(stagingDirectory, "trace.zip");
    await context.tracing.stop({ path: stagedPath });
    await chmod(stagedPath, FILE_MODE);
    await rename(stagedPath, path);
  } finally {
    await rm(stagingDirectory, { recursive: true, force: true });
  }
}

function warnTraceFailure(error: unknown): void {
  console.warn(`Run trace not saved: ${error instanceof Error ? error.message : String(error)}`);
}

export interface RunTraceRequest {
  videoPath: string | undefined;
  secret?: string;
}

export async function startRunTrace(context: BrowserContext, request: RunTraceRequest): Promise<StopRunTrace> {
  const path = request.videoPath ? tracePathForVideo(request.videoPath) : undefined;
  const skipped: StopRunTrace = async () => {};
  if (!path) {
    return skipped;
  }
  try {
    await startScrubbedTracing(context, request.secret);
  } catch (error) {
    warnTraceFailure(error);
    return skipped;
  }
  return () => stopPrivateTracing(context, path).catch(warnTraceFailure);
}
