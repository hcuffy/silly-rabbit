import {
  documentRoute,
  evaluateCookies,
  evaluateDocumentHeaders,
  evaluateMixedContent,
  evaluateOpenerLinks,
  evaluateSensitiveQuery,
  evaluateServerErrorBody,
  isInspectableErrorContentType,
  MAX_INSPECTED_BODY_BYTES,
  MAX_INSPECTED_CONTENT_LENGTH_BYTES,
  type AuditSignal,
  type CookieFlags,
} from "@silly-rabbit/engine";
import type { Page, Response } from "playwright";
import { isMainFrameNavigation, pageUrlOf } from "./requestContext.js";
import { createSignalCollector } from "./signalCollector.js";

export interface SecurityCollection {
  signals: AuditSignal[];
  headerCheckedRoutes: string[];
}

export interface SecurityObserver {
  collect(): Promise<SecurityCollection>;
}

const OPENER_LINK_COUNT_SCRIPT = `Array.from(document.querySelectorAll('a[target="_blank"]')).filter((link) => {
  const tokens = (link.getAttribute("rel") || "").toLowerCase().split(/\\s+/);
  return tokens.includes("opener") && !tokens.includes("noopener") && !tokens.includes("noreferrer");
}).length`;

export function attachSecurityObserver(page: Page): SecurityObserver {
  const collector = createSignalCollector();
  const checkedRoutes = new Set<string>();

  const inspectErrorBody = async (response: Response): Promise<void> => {
    const headers = response.headers();
    const contentType = headers["content-type"] ?? "";
    const declaredLength = Number(headers["content-length"] ?? 0);
    if (!isInspectableErrorContentType(contentType) || declaredLength > MAX_INSPECTED_CONTENT_LENGTH_BYTES) {
      return;
    }
    const bytes = await response.body();
    const body = bytes.subarray(0, MAX_INSPECTED_BODY_BYTES).toString("utf8");
    const pageUrl = pageUrlOf(page, response.request());
    collector.record(evaluateServerErrorBody({ url: response.url(), pageUrl, status: response.status(), contentType, body }));
  };

  page.on("response", (response) => {
    const request = response.request();
    const status = response.status();
    if (isMainFrameNavigation(page, request) && (status < 300 || status >= 400)) {
      for (const signal of evaluateDocumentHeaders({ url: response.url(), headers: response.headers() })) {
        collector.record(signal);
      }
      if (status < 300 && response.url().startsWith("http")) {
        checkedRoutes.add(documentRoute(response.url()));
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
    collector.record(evaluateMixedContent(page.url(), request.url()));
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
      const headerCheckedRoutes = [...checkedRoutes];
      checkedRoutes.clear();
      return { signals: collector.drain(), headerCheckedRoutes };
    },
  };
}
