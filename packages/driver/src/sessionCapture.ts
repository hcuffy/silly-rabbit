import { SENSITIVE_FIELD_PATTERN, type PageOutcome, type SessionRecordingStep } from "@silly-rabbit/shared";
import type { Page, Response } from "playwright";
import { installElementDescriber } from "./sessionElementDescriber.js";
import { installOutcomeListeners } from "./sessionOutcomeListeners.js";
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
  noteDirectNavigation(url: string): void;
  flush(): Promise<void>;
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

type PageEvent = Omit<SessionRecordingStep, "timestampOffsetMs">;
type OutcomeEvent = PageOutcome & { action: "outcome" };

function isSameTarget(a: Omit<SessionRecordingStep, "timestampOffsetMs">, b: SessionRecordingStep): boolean {
  if (a.selectorStrategy !== b.selectorStrategy || a.pageIndex !== b.pageIndex || a.matchIndex !== b.matchIndex) {
    return false;
  }
  if (a.frameSelectors?.join() !== b.frameSelectors?.join()) {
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
  const directNavigations = new Set<string>();

  const recordOutcome = (source: Page, event: OutcomeEvent): void => {
    const { headings, texts, hasAlert, frameSelectors } = event;
    const lastStep = steps.at(-1);
    const isSamePage = (lastStep?.pageIndex ?? 0) === Math.max(openPages.indexOf(source), 0);
    if (lastStep && isSamePage && lastStep.frameSelectors?.join() === frameSelectors?.join()) {
      lastStep.outcome = { headings, texts, hasAlert, ...(frameSelectors ? { frameSelectors } : {}) };
    }
  };

  const recordPageStep = (source: Page, partial: Omit<SessionRecordingStep, "timestampOffsetMs">): void => {
    const pageIndex = openPages.indexOf(source);
    recordStep(pageIndex > 0 ? { ...partial, pageIndex } : partial);
  };

  const watchPage = (watched: Page): void => {
    if (openPages.includes(watched)) {
      return;
    }
    const pageIndex = openPages.push(watched) - 1;
    let hasSkippedInitialNavigation = watched === page && page.url() !== "about:blank";
    watched.on("framenavigated", (frame) => {
      if (frame !== watched.mainFrame()) {
        return;
      }
      const isOpeningNavigation = pageIndex === 0 ? !hasSkippedInitialNavigation : !steps.some((step) => step.pageIndex === pageIndex);
      hasSkippedInitialNavigation = true;
      if (!isOpeningNavigation) {
        const direct = directNavigations.delete(frame.url());
        recordPageStep(watched, { action: "navigate", selectorStrategy: "css", value: frame.url(), ...(direct ? { direct } : {}) });
      }
    });
  };

  watchPage(page);
  context.on("page", watchPage);

  await context.exposeBinding(CAPTURE_BINDING_NAME, (source, event: PageEvent | OutcomeEvent) => {
    watchPage(source.page);
    if (event.action === "outcome") {
      recordOutcome(source.page, event);
    } else {
      recordPageStep(source.page, event);
    }
  });
  await context.addInitScript({ content: KEEP_NAMES_SHIM });
  const scripts = [
    { script: installElementDescriber, argument: SENSITIVE_FIELD_PATTERN.source },
    { script: installOutcomeListeners, argument: CAPTURE_BINDING_NAME },
    { script: installPageListeners, argument: CAPTURE_BINDING_NAME },
  ];
  for (const { script, argument } of scripts) {
    await context.addInitScript(script, argument);
  }
  if (page.url() !== "about:blank") {
    for (const frame of page.frames()) {
      await frame.evaluate(KEEP_NAMES_SHIM);
      for (const { script, argument } of scripts) {
        await frame.evaluate(script, argument);
      }
    }
  }

  const flush = async (): Promise<void> => {
    for (const open of openPages.filter((candidate) => !candidate.isClosed())) {
      for (const frame of open.frames()) {
        await frame
          .evaluate(() => (globalThis as unknown as { __sillyRabbitFlushOutcome?: () => void }).__sillyRabbitFlushOutcome?.())
          .catch(() => undefined);
      }
    }
  };

  return {
    getSteps: () => steps,
    getNetworkCaptures: () => networkCaptures,
    noteDirectNavigation: (url) => directNavigations.add(new URL(url).href),
    flush,
  };
}
