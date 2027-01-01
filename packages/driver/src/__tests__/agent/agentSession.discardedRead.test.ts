import { runEngineLoop, type AnthropicLike, type CapturedObservation } from "@silly-rabbit/engine";
import { DEFAULT_AUDIT_CONFIG, type AuditConfig, type Finding } from "@silly-rabbit/shared";
import type { Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAgentSession } from "../../agent/agentSession.js";
import { attachAudit } from "../../audit/auditHandle.js";
import { attachCapture } from "../../capture.js";
import { launchChromium } from "../../launchChromium.js";

const PAGE_URL = "http://fixture.test/";
const PAGE = `<!doctype html><html lang="en"><head><title>t</title></head><body><main><h1>Home</h1><button></button></main></body></html>`;

const onlyAccessibility: AuditConfig = { ...DEFAULT_AUDIT_CONFIG, securityEnabled: false, performanceEnabled: false };

const unusedJudge: AnthropicLike = {
  messages: {
    create: () => {
      throw new Error("accessibility checks must not call a model");
    },
  },
};

describe("agent session — a capture discarded because the page moved to an excluded route", () => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await launchChromium();
  });

  afterAll(async () => {
    await browser.close();
  });

  async function record(excludedVisits: boolean[]): Promise<CapturedObservation> {
    const context = await browser.newContext();
    try {
      await context.route(`${PAGE_URL}**`, (route) => route.fulfill({ contentType: "text/html", body: PAGE }));
      const page = await context.newPage();
      const capture = attachCapture(page, await attachAudit(page, onlyAccessibility));
      await page.goto(PAGE_URL);
      const session = createAgentSession({ page, capture, baseUrl: PAGE_URL, takeExcludedVisit: () => excludedVisits.shift() ?? false });
      return await session.recordObservation();
    } finally {
      await context.close();
    }
  }

  async function judgeRun(observation: CapturedObservation, existingFindings: Finding[]) {
    return runEngineLoop({
      runId: "a11y-run",
      charter: "a11y",
      mode: "agent",
      observations: [observation],
      existingBaselines: [],
      existingFindings,
      audit: onlyAccessibility,
      judge: { clientFactory: () => unusedJudge },
    });
  }

  const landedDuringCapture = [false, true];

  it("keeps the accessibility findings when the page is captured again", async () => {
    const observation = await record([...landedDuringCapture]);

    expect(observation.auditSignals?.map((signal) => signal.rule)).toEqual(["button-link-name-missing"]);
  });

  it("does not resolve an earlier accessibility finding that is still there", async () => {
    const first = await judgeRun(await record([]), []);
    const second = await judgeRun(await record([...landedDuringCapture]), first.findings);

    expect(first.findings.map((finding) => finding.status)).toEqual(["NEW"]);
    expect(second.findings.map((finding) => finding.status)).toEqual(["RECURRING"]);
  });
});
