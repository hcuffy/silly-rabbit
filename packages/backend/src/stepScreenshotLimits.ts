import { readNonNegativeInteger, readNonNegativeNumber } from "@silly-rabbit/shared";
import { DEFAULT_STEP_SCREENSHOT_MAX_PER_RUN, DEFAULT_STEP_SCREENSHOT_STORAGE_CAP_BYTES } from "./stepScreenshotStore.js";

const BYTES_PER_MB = 1024 * 1024;

export function readStepScreenshotLimits(environment: NodeJS.ProcessEnv) {
  const capMegabytes = readNonNegativeNumber(environment, "STEP_SCREENSHOT_STORAGE_CAP_MB", DEFAULT_STEP_SCREENSHOT_STORAGE_CAP_BYTES / BYTES_PER_MB);
  return {
    stepScreenshotMaxPerRun: readNonNegativeInteger(environment, "STEP_SCREENSHOT_MAX_PER_RUN", DEFAULT_STEP_SCREENSHOT_MAX_PER_RUN),
    stepScreenshotStorageCapBytes: capMegabytes * BYTES_PER_MB,
  };
}
