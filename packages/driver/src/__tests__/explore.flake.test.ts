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
});
