import type { CapturedObservation, HttpErrorSignal } from "@silly-rabbit/engine";
import { parseAriaSnapshot, redactSnapshotValues } from "@silly-rabbit/engine";
import type { Page } from "playwright";
import type { AuditHandle } from "./audit/auditHandle.js";
import { readPasswordValues } from "./passwordValues.js";
import { readRenderedState } from "./renderReadiness.js";
import { settlePage, trackRequestActivity } from "./settlePage.js";

export const MAX_CAPTURE_ATTEMPTS = 3;

interface PageState {
  url: string;
  documentTitle: string;
  ariaSnapshot: string;
  screenshotBuffer: Buffer | undefined;
}

export interface CaptureHandle {
  reset(): void;
  read(): { consoleErrors: string[]; httpErrors: HttpErrorSignal[] };
  audit?: AuditHandle;
  identity?: string;
}

export function attachCapture(page: Page, audit?: AuditHandle, identity?: string): CaptureHandle {
  let consoleErrors: string[] = [];
  let httpErrors: HttpErrorSignal[] = [];

  trackRequestActivity(page);

  page.on("console", (message) => {
    if (message.type() === "error") {
      consoleErrors.push(message.text());
    }
  });

  page.on("pageerror", (error) => {
    consoleErrors.push(error.message);
  });

  page.on("response", (response) => {
    const status = response.status();
    if (status >= 400) {
      httpErrors.push({ method: response.request().method(), url: response.url(), status });
    }
  });

  return {
    audit,
    identity,
    reset() {
      consoleErrors = [];
      httpErrors = [];
    },
    read() {
      return { consoleErrors: [...consoleErrors], httpErrors: [...httpErrors] };
    },
  };
}

async function readPageState(page: Page): Promise<PageState> {
  const url = page.url();
  const documentTitle = await page.title();
  const snapshotFrames = [page.mainFrame()];
  const typedPasswords = await readPasswordValues(page, snapshotFrames);
  const rawSnapshot = await page.ariaSnapshot({ boxes: true });
  const ariaSnapshot = redactSnapshotValues(rawSnapshot, [...typedPasswords, ...(await readPasswordValues(page, snapshotFrames))]);
  const screenshotBuffer = await page.screenshot().catch(() => undefined);
  return { url, documentTitle, ariaSnapshot, screenshotBuffer };
}

async function readConsistentPageState(page: Page): Promise<PageState> {
  for (let attempt = 1; attempt < MAX_CAPTURE_ATTEMPTS; attempt += 1) {
    const state = await readPageState(page);
    if (page.url() === state.url && (await page.title()) === state.documentTitle) {
      return state;
    }
    await settlePage(page);
  }
  return readPageState(page);
}

export async function captureObservation(page: Page, handle: CaptureHandle): Promise<CapturedObservation> {
  const { url, documentTitle, ariaSnapshot, screenshotBuffer } = await readConsistentPageState(page);
  const tree = parseAriaSnapshot(ariaSnapshot);
  const renderPending = (await readRenderedState(page)) === undefined;
  const { consoleErrors, httpErrors } = handle.read();
  const auditCollection = await handle.audit?.collect().catch(() => undefined);
  const accessibility = await handle.audit?.inspect?.().catch(() => ({ signals: [], isIncomplete: true }));
  const auditSignals = [...(auditCollection?.signals ?? []), ...(accessibility?.signals ?? [])];

  const observation: CapturedObservation = {
    url,
    ariaSnapshot,
    documentTitle,
    isBlank: tree.children.length === 0,
  };
  if (handle.identity) {
    observation.identity = handle.identity;
  }
  if (renderPending) {
    observation.renderPending = true;
  }
  if (accessibility?.isIncomplete) {
    observation.isAccessibilityScanIncomplete = true;
  }
  if (consoleErrors.length > 0) {
    observation.consoleErrors = consoleErrors;
  }
  if (httpErrors.length > 0) {
    observation.httpErrors = httpErrors;
  }
  if (auditSignals.length > 0) {
    observation.auditSignals = auditSignals;
  }
  if (auditCollection?.headerCheckedRoutes && auditCollection.headerCheckedRoutes.length > 0) {
    observation.headerCheckedRoutes = auditCollection.headerCheckedRoutes;
  }
  if (auditCollection?.performanceSample) {
    observation.performanceSample = auditCollection.performanceSample;
  }
  if (screenshotBuffer) {
    observation.screenshotBuffer = screenshotBuffer;
  }

  return observation;
}
