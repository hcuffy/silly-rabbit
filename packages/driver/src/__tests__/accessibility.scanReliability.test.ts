import { runEngineLoop, type AnthropicLike, type CapturedObservation } from "@silly-rabbit/engine";
import { DEFAULT_AUDIT_CONFIG, type AuditConfig, type Finding } from "@silly-rabbit/shared";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { attachAudit } from "../audit/auditHandle.js";
import { explore } from "../explore.js";
import { launchChromium } from "../launchChromium.js";

const BLOCK_SCANNER = `<script>Object.defineProperty(window, "axe", { set() { throw new Error("blocked"); } });</script>`;
const FAINT = `<p style="color:#bbb;background:#fff">Faint text</p>`;

function markup(body: string, head = "<title>Page</title>"): string {
  return `<!doctype html><html lang="en"><head>${head}</head><body>${body}</body></html>`;
}

const unusedJudge: AnthropicLike = {
  messages: {
    create: () => {
      throw new Error("accessibility checks must not call a model");
    },
  },
};

const THREE_RUN_TIMEOUT_MS = 30_000;

describe("accessibility scan reliability (real chromium)", () => {
  let browser: Browser;
  let stylesheetServer: Server;
  let server: Server;
  let baseUrl: string;
  let blocked: "nothing" | "page" | "frame" = "nothing";

  async function listen(target: Server): Promise<string> {
    await new Promise<void>((resolve) => target.listen(0, "127.0.0.1", resolve));
    return `http://127.0.0.1:${(target.address() as AddressInfo).port}`;
  }

  beforeAll(async () => {
    browser = await launchChromium();
    stylesheetServer = createServer((_request, response) => response.writeHead(200, { "content-type": "text/css" }).end("h1{color:#000}"));
    const stylesheetUrl = `${await listen(stylesheetServer)}/style.css`;
    server = createServer((request, response) => {
      const pages: Record<string, () => string> = {
        "/styled": () => markup("<main><h1>Title</h1></main>", `<title>Page</title><link rel="stylesheet" href="${stylesheetUrl}">`),
        "/bare-frame": () => markup(`<main><h1>Title</h1><iframe title="Bare" src="/bare"></iframe></main>`),
        "/bare": () => "<!doctype html><html><head><meta name='viewport' content='user-scalable=no'></head><body><p>Bare</p></body></html>",
        "/flaky": () => markup(`${blocked === "page" ? BLOCK_SCANNER : ""}<main><h1>Title</h1>${FAINT}</main>`),
        "/flaky-frame": () => markup(`<main><h1>Title</h1><input><iframe title="Child" src="/child"></iframe></main>`),
        "/child": () => markup(`${blocked === "frame" ? BLOCK_SCANNER : ""}<input>`),
      };
      const body = pages[request.url ?? ""]?.() ?? markup("<main><h1>Home</h1></main>");
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(body);
    });
    baseUrl = await listen(server);
  });

  afterAll(async () => {
    await browser.close();
    await Promise.all([server, stylesheetServer].map((target) => new Promise<void>((resolve) => target.close(() => resolve()))));
  });

  const audit: AuditConfig = { ...DEFAULT_AUDIT_CONFIG, securityEnabled: false, performanceEnabled: false };

  function visit(route: string): Promise<CapturedObservation[]> {
    return explore({ charter: "a11y", mode: "smoke", baseUrl, browser, routes: { include: [route] }, audit });
  }

  async function judgeRun(route: string, existingFindings: Finding[]) {
    return runEngineLoop({
      runId: "a11y-run",
      charter: "a11y",
      mode: "smoke",
      observations: await visit(route),
      existingBaselines: [],
      existingFindings,
      audit,
      judge: { clientFactory: () => unusedJudge },
    });
  }

  it("logs no console error while scanning a page with a cross-origin stylesheet", async () => {
    const context = await browser.newContext();
    try {
      const page = await context.newPage();
      const errors: string[] = [];
      page.on("console", (message) => message.type() === "error" && errors.push(message.text()));
      page.on("pageerror", (error) => errors.push(error.message));
      const handle = await attachAudit(page, audit);
      await page.goto(`${baseUrl}/styled`, { waitUntil: "networkidle" });
      await handle?.inspect?.();
      await page.waitForTimeout(500);

      expect(errors).toEqual([]);
    } finally {
      await context.close();
    }
  });

  it("keeps page-level rules out of iframes", async () => {
    const rules = (await visit("/bare-frame")).flatMap((observation) => observation.auditSignals ?? []).map((signal) => signal.rule);

    expect(rules).toEqual([]);
  });

  it.each([
    ["page", "/flaky"],
    ["frame", "/flaky-frame"],
  ] as const)(
    "neither resolves nor reopens findings when a %s scan fails between two good runs",
    async (failure, route) => {
      const first = await judgeRun(route, []);
      blocked = failure;
      const failed = await judgeRun(route, first.findings);
      blocked = "nothing";
      const stored = first.findings.map((finding) => failed.findings.find((updated) => updated.id === finding.id) ?? finding);
      const third = await judgeRun(route, stored);

      expect(first.findings.length).toBeGreaterThan(0);
      expect(failed.findings.filter((finding) => finding.status === "RESOLVED")).toEqual([]);
      expect(third.findings.map((finding) => finding.status)).toEqual(first.findings.map(() => "RECURRING"));
    },
    THREE_RUN_TIMEOUT_MS,
  );
});
