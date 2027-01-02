import { runEngineLoop, type AnthropicLike } from "@silly-rabbit/engine";
import { DEFAULT_AUDIT_CONFIG, type AuditConfig, type Finding } from "@silly-rabbit/shared";
import dayjs from "dayjs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { attachAudit } from "../audit/auditHandle.js";
import { explore } from "../explore.js";
import { launchChromium } from "../launchChromium.js";

const TEST_TIMEOUT_MS = 60_000;
const HANG_SCANNER = `<script>Object.defineProperty(window, "axe", { set() {}, get: () => ({ run: () => new Promise(() => {}) }) });</script>`;
const LAZY_FRAME = `<div style="height:20000px"></div><iframe title="Lazy" loading="lazy" src="/child"></iframe>`;
const SANDBOXED_FRAMES = `<iframe title="Sandboxed" sandbox src="/child"></iframe>
<iframe title="Same origin" sandbox="allow-same-origin" src="/nested"></iframe>`;

function markup(body: string): string {
  return `<!doctype html><html lang="en"><head><title>Page</title></head><body>${body}</body></html>`;
}

const unusedJudge: AnthropicLike = {
  messages: {
    create: () => {
      throw new Error("accessibility checks must not call a model");
    },
  },
};

describe("accessibility scanning of iframes (real chromium)", () => {
  let browser: Browser;
  let server: Server;
  let baseUrl: string;
  let fixed = false;

  beforeAll(async () => {
    browser = await launchChromium();
    server = createServer((request, response) => {
      const control = fixed ? `<input aria-label="Name">` : "<input>";
      const pages: Record<string, string> = {
        "/lazy": markup(`<main><h1>Title</h1>${control}${LAZY_FRAME}</main>`),
        "/sandboxed": markup(`<main><h1>Title</h1>${control}${SANDBOXED_FRAMES}</main>`),
        "/hanging": markup(`<main><h1>Title</h1>${`<iframe title="Hanging" src="/hang"></iframe>`.repeat(3)}</main>`),
        "/hang": markup(HANG_SCANNER),
        "/crowded": markup(`<main><h1>Title</h1>${`<iframe title="Frame" src="/child"></iframe>`.repeat(21)}</main>`),
        "/undecided": markup(`<main><h1>Title</h1><p style="background: linear-gradient(black, white); color: gray">Faded text</p></main>`),
        "/nested": markup(`<iframe title="Inner" src="/child"></iframe>`),
        "/child": markup("<input>"),
      };
      const body = pages[request.url ?? ""] ?? markup("<main><h1>Home</h1></main>");
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(body);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await browser.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  const audit: AuditConfig = { ...DEFAULT_AUDIT_CONFIG, securityEnabled: false, performanceEnabled: false };

  async function timedInspection(route: string) {
    const context = await browser.newContext();
    try {
      const page = await context.newPage();
      const handle = await attachAudit(page, audit);
      await page.goto(`${baseUrl}${route}`);
      const startedAt = dayjs();
      const inspection = await handle?.inspect?.();
      return { inspection, elapsedMs: dayjs().diff(startedAt) };
    } finally {
      await context.close();
    }
  }

  async function judgeRun(route: string, existingFindings: Finding[]) {
    return runEngineLoop({
      runId: "a11y-run",
      charter: "a11y",
      mode: "smoke",
      observations: await explore({ charter: "a11y", mode: "smoke", baseUrl, browser, routes: { include: [route] }, audit }),
      existingBaselines: [],
      existingFindings,
      audit,
      judge: { clientFactory: () => unusedJudge },
    });
  }

  it.each(["/lazy", "/sandboxed"])(
    "resolves a fixed finding and stays fast on %s, which holds frames that can never be scanned",
    async (route) => {
      fixed = false;
      const broken = await judgeRun(route, []);
      fixed = true;
      const repaired = await judgeRun(route, broken.findings);
      const { inspection, elapsedMs } = await timedInspection(route);
      fixed = false;

      expect(broken.findings.map((finding) => finding.audit?.rule)).toEqual(["control-name-missing"]);
      expect(repaired.findings.map((finding) => finding.status)).toEqual(["RESOLVED"]);
      expect(inspection?.isIncomplete).toBe(false);
      expect(elapsedMs).toBeLessThan(8000);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "reports the scan as incomplete and warns when a page has more iframes than it checks",
    async () => {
      const warned = vi.spyOn(console, "warn").mockImplementation(() => undefined);

      const { inspection } = await timedInspection("/crowded");

      expect(inspection?.isIncomplete).toBe(true);
      expect(warned.mock.calls.flat().join("\n")).toContain("first 20 of 21 iframes");
      warned.mockRestore();
    },
    TEST_TIMEOUT_MS,
  );

  it("surfaces a contrast check axe cannot decide as a low finding", async () => {
    const { inspection } = await timedInspection("/undecided");

    const undecided = inspection?.signals.find((signal) => signal.category === "ACCESSIBILITY" && signal.rule === "color-contrast-undecided");
    expect(undecided).toMatchObject({ severity: "LOW" });
  });

  it(
    "shares one time budget across hanging frames and reports the scan as incomplete",
    async () => {
      const { inspection, elapsedMs } = await timedInspection("/hanging");

      expect(inspection?.isIncomplete).toBe(true);
      expect(elapsedMs).toBeLessThan(20_000);
    },
    TEST_TIMEOUT_MS,
  );
});
