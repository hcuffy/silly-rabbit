import type { SessionRecordingStep } from "@silly-rabbit/shared";
import type { Page, Response } from "playwright";
import { installPageListeners } from "./sessionPageListeners.js";

export interface RawNetworkCapture {
  url: string;
  method: string;
  status: number;
  body: Buffer;
  timestampOffsetMs: number;
}

export interface SessionCaptureHandle {
  getSteps(): SessionRecordingStep[];
  getNetworkCaptures(): RawNetworkCapture[];
}

export interface SessionCaptureOptions {
  onStep?: (step: SessionRecordingStep) => void;
}

const CAPTURED_RESOURCE_TYPES = new Set(["xhr", "fetch"]);

function isJsonResponse(contentType: string | undefined): boolean {
  return (contentType ?? "").toLowerCase().includes("json");
}

const CAPTURE_BINDING_NAME = "__sillyRabbitRecordStep";
const KEEP_NAMES_SHIM = "globalThis.__name ||= (target) => target;";

function isSameTarget(a: Omit<SessionRecordingStep, "timestampOffsetMs">, b: SessionRecordingStep): boolean {
  if (a.selectorStrategy !== b.selectorStrategy || a.pageIndex !== b.pageIndex) {
    return false;
  }
  return a.selectorStrategy === "role" ? a.role === b.role && a.accessibleName === b.accessibleName : a.cssSelector === b.cssSelector;
}

// eslint-disable-next-line max-params -- named options param, not a raw scalar
export async function attachSessionCapture(
  page: Page,
  recordingStartedAt: Date,
  targetOrigin: string,
  options: SessionCaptureOptions = {},
): Promise<SessionCaptureHandle> {
  const steps: SessionRecordingStep[] = [];
  const networkCaptures: RawNetworkCapture[] = [];

  const context = page.context();

  context.on("response", (response: Response) => {
    void (async () => {
      const request = response.request();
      if (!CAPTURED_RESOURCE_TYPES.has(request.resourceType())) {
        return;
      }
      if (new URL(response.url()).origin !== targetOrigin) {
        return;
      }
      if (!isJsonResponse(response.headers()["content-type"])) {
        return;
      }

      const body = await response.body().catch(() => undefined);
      if (!body) {
        return;
      }

      networkCaptures.push({
        url: response.url(),
        method: request.method(),
        status: response.status(),
        body,
        timestampOffsetMs: Date.now() - recordingStartedAt.getTime(),
      });
    })();
  });

  const recordStep = (partial: Omit<SessionRecordingStep, "timestampOffsetMs">): void => {
    const timestampOffsetMs = Date.now() - recordingStartedAt.getTime();
    const lastStep = steps.at(-1);
    if (partial.action === "fill" && lastStep?.action === "fill" && isSameTarget(partial, lastStep)) {
      lastStep.value = partial.value;
      lastStep.timestampOffsetMs = timestampOffsetMs;
      options.onStep?.(lastStep);
      return;
    }
    const step: SessionRecordingStep = { ...partial, timestampOffsetMs };
    steps.push(step);
    options.onStep?.(step);
  };

  const openPages: Page[] = [];

  const recordPageStep = (source: Page, partial: Omit<SessionRecordingStep, "timestampOffsetMs">): void => {
    const pageIndex = openPages.indexOf(source);
    recordStep(pageIndex > 0 ? { ...partial, pageIndex } : partial);
  };

  const watchPage = (watched: Page): void => {
    if (openPages.includes(watched)) {
      return;
    }
    const pageIndex = openPages.push(watched) - 1;
    let hasSkippedInitialNavigation = false;
    watched.on("framenavigated", (frame) => {
      if (frame !== watched.mainFrame()) {
        return;
      }
      const isOpeningNavigation = pageIndex === 0 ? !hasSkippedInitialNavigation : !steps.some((step) => step.pageIndex === pageIndex);
      hasSkippedInitialNavigation = true;
      if (!isOpeningNavigation) {
        recordPageStep(watched, { action: "navigate", selectorStrategy: "css", value: frame.url() });
      }
    });
  };

  watchPage(page);
  context.on("page", watchPage);

  await context.exposeBinding(CAPTURE_BINDING_NAME, (source, event: Omit<SessionRecordingStep, "timestampOffsetMs">) => {
    watchPage(source.page);
    recordPageStep(source.page, event);
  });
  await context.addInitScript({ content: KEEP_NAMES_SHIM });
  await context.addInitScript(installPageListeners, CAPTURE_BINDING_NAME);

  return { getSteps: () => steps, getNetworkCaptures: () => networkCaptures };
}
