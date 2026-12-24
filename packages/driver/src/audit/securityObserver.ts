import {
  evaluateCookies,
  evaluateDocumentHeaders,
  evaluateMixedContent,
  evaluateOpenerLinks,
  evaluateSensitiveQuery,
  evaluateServerErrorBody,
  isInspectableErrorContentType,
  MAX_INSPECTED_CONTENT_LENGTH_BYTES,
  type AuditSignal,
  type CookieFlags,
} from "@silly-rabbit/engine";
import type { Frame, Page, Request, Response } from "playwright";
import { createSignalCollector } from "./signalCollector.js";

export interface SecurityObserver {
  collect(): Promise<AuditSignal[]>;
}

const OPENER_LINK_COUNT_SCRIPT = `Array.from(document.querySelectorAll('a[target="_blank"]')).filter((link) => {
  const tokens = (link.getAttribute("rel") || "").toLowerCase().split(/\\s+/);
  return tokens.includes("opener") && !tokens.includes("noopener") && !tokens.includes("noreferrer");
}).length`;

function frameOf(request: Request): Frame | undefined {
  try {
    return request.frame();
  } catch {
    return undefined;
  }
}

function isMainFrameNavigation(page: Page, request: Request): boolean {
  return request.isNavigationRequest() && frameOf(request) === page.mainFrame();
}

export function attachSecurityObserver(page: Page): SecurityObserver {
  const collector = createSignalCollector();

  const inspectErrorBody = async (response: Response): Promise<void> => {
    const headers = response.headers();
    const contentType = headers["content-type"] ?? "";
    const declaredLength = Number(headers["content-length"] ?? 0);
    if (!isInspectableErrorContentType(contentType) || declaredLength > MAX_INSPECTED_CONTENT_LENGTH_BYTES) {
      return;
    }
    const body = await response.text();
    collector.record(evaluateServerErrorBody({ url: response.url(), status: response.status(), contentType, body }));
  };

  page.on("response", (response) => {
    const request = response.request();
    const status = response.status();
    if (isMainFrameNavigation(page, request) && (status < 300 || status >= 400)) {
      for (const signal of evaluateDocumentHeaders({ url: response.url(), headers: response.headers() })) {
        collector.record(signal);
      }
    }
    if (status >= 500) {
      collector.track(inspectErrorBody(response));
    }
  });

  page.on("request", (request) => {
    if (isMainFrameNavigation(page, request)) {
      for (const signal of evaluateSensitiveQuery(request.url())) {
        collector.record(signal);
      }
      return;
    }
    const documentUrl = frameOf(request)?.url();
    if (documentUrl) {
      collector.record(evaluateMixedContent(documentUrl, request.url()));
    }
  });

  const collectCookieSignals = async (): Promise<void> => {
    const url = page.url();
    if (!url.startsWith("http")) {
      return;
    }
    const cookies = await page.context().cookies(url);
    const flags: CookieFlags[] = cookies.map(({ name, httpOnly, secure, sameSite }) => ({ name, httpOnly, secure, sameSite }));
    for (const signal of evaluateCookies(url, flags)) {
      collector.record(signal);
    }
  };

  const collectOpenerLinkSignal = async (): Promise<void> => {
    const count: unknown = await page.evaluate(OPENER_LINK_COUNT_SCRIPT);
    collector.record(typeof count === "number" ? evaluateOpenerLinks(page.url(), count) : undefined);
  };

  return {
    async collect() {
      await collector.settle();
      for (const signal of evaluateSensitiveQuery(page.url())) {
        collector.record(signal);
      }
      await Promise.allSettled([collectCookieSignals(), collectOpenerLinkSignal()]);
      return collector.drain();
    },
  };
}
