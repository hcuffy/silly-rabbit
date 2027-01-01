import type { CapturedObservation } from "@silly-rabbit/engine";
import { deriveFingerprint, needsConfirmation } from "@silly-rabbit/engine";
import type { Baseline } from "@silly-rabbit/shared";
import { chromium, type Browser, type BrowserContext } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { explore } from "../explore.js";

const BASE_URL = "http://flake.local";
const ABORT = "abort";
const LATE_TABLE_DELAY_MS = 1_500;
const TABLE = "<table><tr><td>Order 1</td></tr></table>";
const HEALTHY = `<html><head><title>Shop</title></head><body><main><h1>Orders</h1>${TABLE}</main></body></html>`;
const LATE = `<html><head><title>Shop</title></head><body><main><h1>Orders</h1></main>
<script>setTimeout(() => document.querySelector("main").insertAdjacentHTML("beforeend", ${JSON.stringify(TABLE)}), ${LATE_TABLE_DELAY_MS});</script>
</body></html>`;
const BROKEN = "<html><head><title>Shop</title></head><body><main><h1>Orders</h1></main></body></html>";
const LOGIN = "<html><head><title>Login</title></head><body><main><h1>Sign in</h1></main></body></html>";
const UNNAMED_BUTTON_PAGE = BROKEN.replace("</h1>", "</h1><button></button>");
const LOGIN_WITH_IMAGE = LOGIN.replace("</h1>", '</h1><img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" width="20" height="20">');
const TO_LOGIN = `<html><body><script>location.replace("/login")</script></body></html>`;
const STACK_TRACE = "TypeError: boom\n    at handler (/srv/app/server.js:10:5)\n    at next (/srv/app/router.js:3:1)";
const LATE_SIGNALS = `<html><head><title>Shop</title></head><body><main><h1>Orders</h1><button></button></main>
<script>console.error("EARLY CRASH");
setTimeout(() => {
  console.error("LATE CRASH");
  fetch("/api/orders");
  document.querySelector("button").remove();
  document.querySelector("main").insertAdjacentHTML("beforeend", ${JSON.stringify(TABLE)});
}, ${LATE_TABLE_DELAY_MS});</script>
</body></html>`;

describe("explore — bounded retry and flake classification (real chromium)", () => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await chromium.launch();
  });

  afterAll(async () => {
    await browser.close();
  });

  async function visit(bodies: string[], baseline?: Baseline): Promise<CapturedObservation> {
    let requestCount = 0;
    const [observation] = await explore({
      charter: "test the orders flow",
      mode: "smoke",
      baseUrl: BASE_URL,
      browser,
      maxSteps: 1,
      isSuspectObservation: (candidate) => needsConfirmation(candidate, baseline),
      installRoutes: async (context: BrowserContext) => {
        await context.route(`${BASE_URL}/**`, (route) => {
          const body = bodies[Math.min(requestCount, bodies.length - 1)] ?? ABORT;
          requestCount += 1;
          if (body === STACK_TRACE) {
            return route.fulfill({ status: 500, contentType: "text/plain", body });
          }
          return body === ABORT ? route.abort() : route.fulfill({ contentType: "text/html", body });
        });
      },
    });
    return observation as CapturedObservation;
  }

  async function healthyBaseline(): Promise<Baseline> {
    const { ariaSnapshot } = await visit([HEALTHY]);
    return { screenId: "orders", ...deriveFingerprint(ariaSnapshot), capturedAt: new Date(), runId: "run-1" };
  }

  it("marks late content that appears on recapture as flaky and captures the finished page", async () => {
    const baseline = await healthyBaseline();

    const observation = await visit([LATE], baseline);

    expect(observation.flaky).toBe(true);
    expect(observation.ariaSnapshot).toContain("Order 1");
  });

  it("leaves a persistent difference unflagged so it still fails", async () => {
    const observation = await visit([BROKEN], await healthyBaseline());

    expect(observation.flaky).toBeUndefined();
    expect(observation.ariaSnapshot).not.toContain("Order 1");
  });

  it("retries a navigation that failed once and marks it flaky", async () => {
    const observation = await visit([ABORT, HEALTHY]);

    expect(observation.loadFailed).toBeUndefined();
    expect(observation.flaky).toBe(true);
  });

  it("keeps the divergent capture and its own violations when the reload redirects to login", async () => {
    const observation = await visit([UNNAMED_BUTTON_PAGE, TO_LOGIN, LOGIN_WITH_IMAGE], await healthyBaseline());

    const rules = observation.auditSignals?.map((signal) => signal.rule) ?? [];
    expect(observation.flaky).toBeUndefined();
    expect(observation.url).toBe(`${BASE_URL}/`);
    expect(observation.ariaSnapshot).toContain("Orders");
    expect(rules).toContain("button-link-name-missing");
    expect(rules).not.toContain("image-alt-missing");
  });

  it("keeps the divergent capture when the reload aborts", async () => {
    const observation = await visit([BROKEN, ABORT], await healthyBaseline());

    expect(observation.flaky).toBeUndefined();
    expect(observation.url).toBe(`${BASE_URL}/`);
    expect(observation.ariaSnapshot).toContain("Orders");
  });

  it("keeps console and security signals that arrive after the first capture", async () => {
    const observation = await visit([LATE_SIGNALS, STACK_TRACE], await healthyBaseline());

    expect(observation.consoleErrors).toEqual(expect.arrayContaining(["EARLY CRASH", "LATE CRASH"]));
    expect(observation.auditSignals?.map((signal) => signal.rule)).toContain("stack-trace-exposed");
  });

  it("drops accessibility violations that only the loading state had", async () => {
    const observation = await visit([LATE_SIGNALS, STACK_TRACE], await healthyBaseline());

    const rules = observation.auditSignals?.map((signal) => signal.rule) ?? [];
    expect(rules).toContain("document-language-missing");
    expect(rules.filter((rule) => rule.startsWith("button"))).toEqual([]);
  });
});
