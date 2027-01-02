import { deriveFingerprint, deriveScreenId, needsConfirmation, type CapturedObservation } from "@silly-rabbit/engine";
import type { Baseline } from "@silly-rabbit/shared";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { attachCapture, captureObservation } from "../capture.js";
import { captureConfirmed } from "../confirmCapture.js";

const URL = "http://orders.local/";
const FINISH_DELAY_MS = 2_500;
const LIST_SNAPSHOT = '- heading "Orders" [level=1]';
const LIST = "<h1>Orders</h1><ul><li>Order 1</li></ul>";
const DIALOG = `${LIST}<div role="dialog" aria-label="Order detail"><p>Total 10</p></div>`;
const tabs = (selected: number): string =>
  `<h1>Orders</h1><div role="tablist">${["Open", "Closed"]
    .map((name, index) => `<button role="tab" aria-selected="${index === selected}">${name}</button>`)
    .join("")}</div><ul><li>Order 1</li></ul>`;

describe("captureConfirmed — screen state appearing after a loading capture (real chromium)", () => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await chromium.launch();
  });

  afterAll(async () => {
    await browser.close();
  });

  async function confirm(finished: string): Promise<CapturedObservation> {
    const page = await browser.newPage();
    const handle = attachCapture(page);
    await page.route(URL, (route) =>
      route.fulfill({
        contentType: "text/html; charset=utf-8",
        body: `<html><body><h1>Orders</h1><p>Loading…</p>
<script>setTimeout(() => { document.body.innerHTML = ${JSON.stringify(finished)}; }, ${FINISH_DELAY_MS});</script></body></html>`,
      }),
    );
    await page.goto(URL);
    const plainScreenId = deriveScreenId({ url: URL, ariaSnapshot: "" }).screenId;
    const baseline: Baseline = { screenId: plainScreenId, ...deriveFingerprint(LIST_SNAPSHOT), capturedAt: new Date(), runId: "run-1" };
    const observation = await captureConfirmed({
      page,
      capture: () => captureObservation(page, handle),
      isSuspect: (candidate) => needsConfirmation(candidate, deriveScreenId(candidate).screenId === plainScreenId ? baseline : undefined),
    });
    await page.close();
    return observation;
  }

  it.each([
    { state: "an open dialog", finished: DIALOG, expected: "Total 10" },
    { state: "a second selected tab", finished: tabs(1), expected: 'tab "Closed" [selected]' },
  ])("keeps the rendered recapture with $state", async ({ finished, expected }) => {
    const observation = await confirm(finished);

    expect(observation.renderPending).toBeUndefined();
    expect(observation.ariaSnapshot).toContain(expected);
    expect(observation.flaky).toBe(true);
  });
});

describe("captureConfirmed — a dialog gone on the second look (real chromium)", () => {
  it("returns the plain page as flaky", async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage();
    const handle = attachCapture(page);
    let requests = 0;
    await page.route(URL, (route) =>
      route.fulfill({ contentType: "text/html; charset=utf-8", body: `<html><body>${requests++ === 0 ? DIALOG : LIST}</body></html>` }),
    );
    await page.goto(URL);
    const pageScreenId = deriveScreenId({ url: URL, ariaSnapshot: "" }).screenId;
    const pageBaseline: Baseline = { screenId: pageScreenId, ...deriveFingerprint(LIST_SNAPSHOT), capturedAt: new Date(), runId: "run-1" };

    const observation = await captureConfirmed({
      page,
      canReload: true,
      capture: () => captureObservation(page, handle),
      isSuspect: (candidate) => needsConfirmation(candidate, undefined, pageBaseline),
    });
    await browser.close();

    expect(observation.ariaSnapshot).not.toContain("dialog");
    expect(observation.flaky).toBe(true);
  });
});
