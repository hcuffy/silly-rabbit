import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative } from "node:path";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createAgentSession } from "../agent/agentSession.js";
import { attachCapture } from "../capture.js";
import { describeCapturedLoginProblem } from "../loginCaptureVerification.js";
import { persistNetworkCaptures } from "../recordSession.js";
import { attachSessionCapture } from "../sessionCapture.js";

const FIXTURE_URL = "https://fixture.local/";
const FIXTURE_HTML = `<html><body>
  <label for="agree"><span>Agree</span></label><input type="checkbox" id="agree" />
  <label>Colour <select><option value="r">Red</option><option value="g">Green</option></select></label>
</body></html>`;

describe("wave 4 driver behaviour", () => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await chromium.launch();
  });

  afterAll(async () => {
    await browser.close();
  });

  it("records checkbox and select changes as check and select steps only", async () => {
    const page = await browser.newPage();
    const capture = await attachSessionCapture(page, new Date(), new URL(FIXTURE_URL).origin);
    await page.route(`${FIXTURE_URL}**`, (route) => route.fulfill({ contentType: "text/html", body: FIXTURE_HTML }));
    await page.goto(FIXTURE_URL);

    await page.getByText("Agree").click();
    await page.getByRole("combobox").selectOption("g");

    const steps = await vi.waitFor(() => {
      expect(capture.getSteps()).toHaveLength(2);
      return capture.getSteps();
    });
    expect(steps[0]).toMatchObject({ action: "check", role: "checkbox", accessibleName: "Agree", value: "true" });
    expect(steps[1]).toMatchObject({ action: "select", role: "combobox", accessibleName: "Colour", values: ["Green"] });
    await page.close();
  });

  it("reports each agent step at the offset where it started", async () => {
    const page = await browser.newPage();
    let elapsed = 0;
    const offsets: (number | undefined)[] = [];
    const session = createAgentSession({
      page,
      capture: attachCapture(page),
      baseUrl: FIXTURE_URL,
      readVideoOffsetMs: () => (elapsed += 1000),
      onObservation: (_observation, _index, context) => void offsets.push(context.videoOffsetMs),
    });

    await session.recordObservation();
    await session.recordObservation();

    expect(offsets).toEqual([1000, 2000]);
    await page.close();
  });

  it("stores absolute body paths even for a relative capture directory", async () => {
    const directory = await mkdtemp(join(tmpdir(), "silly-rabbit-captures-"));
    const raw = { url: FIXTURE_URL, method: "GET", status: 200, body: Buffer.from("{}"), timestampOffsetMs: 0 };

    const [persisted] = await persistNetworkCaptures("session", [raw], {
      captureDirectory: relative(process.cwd(), directory),
      captureStorageCapBytes: 1_000_000,
    });

    expect(isAbsolute(persisted?.bodyPath ?? "")).toBe(true);
  });
});

describe("captured login verification", () => {
  it("opens neither URL on a production-looking host, even when the host is allowlisted", async () => {
    const problem = await describeCapturedLoginProblem({
      storageState: { cookies: [], origins: [] },
      capturedFromUrl: FIXTURE_URL,
      fallbackUrl: FIXTURE_URL,
      allowedDomains: ["fixture.local"],
      productionUrlPatterns: [/fixture\.local/],
    });

    expect(problem).toContain("no allowed, non-production URL");
  });
});
