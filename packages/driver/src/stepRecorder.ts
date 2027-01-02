import type { SessionRecordingStep } from "@silly-rabbit/shared";
import type { Page } from "playwright";
import { redactNavigationSteps } from "./recordedRun.js";
import { attachSessionCapture, type SessionCaptureHandle } from "./sessionCapture.js";

export interface StepRecorder {
  start: (page: Page) => Promise<void>;
  noteDirectNavigation: (url: string) => void;
  flush: () => Promise<number | undefined>;
  finish: () => Promise<void>;
}

export interface StepRecorderOptions {
  baseUrl: string;
  onRecordedSteps?: (steps: SessionRecordingStep[]) => Promise<void> | void;
}

export function createStepRecorder({ baseUrl, onRecordedSteps }: StepRecorderOptions): StepRecorder {
  let capture: SessionCaptureHandle | undefined;
  const flush = async (): Promise<number | undefined> => {
    await capture?.flush();
    return capture?.getSteps().length;
  };
  return {
    start: async (page) => {
      if (onRecordedSteps) {
        capture = await attachSessionCapture(page, new Date(), new URL(baseUrl).origin);
      }
    },
    noteDirectNavigation: (url) => capture?.noteDirectNavigation(url),
    flush,
    finish: async () => {
      await flush();
      await onRecordedSteps?.(redactNavigationSteps(capture?.getSteps() ?? []));
    },
  };
}
