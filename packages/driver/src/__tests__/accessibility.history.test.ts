import { runEngineLoop } from "@silly-rabbit/engine";
import { DEFAULT_AUDIT_CONFIG, type AuditConfig, type Finding } from "@silly-rabbit/shared";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { explore } from "../explore.js";
import { launchChromium } from "../launchChromium.js";

const FAINT = 'style="color:#bbb;background:#fff"';

function buttons(count: number): string {
  return Array.from({ length: count }, () => '<button style="width:40px;height:40px;margin:8px"></button>').join("");
}

describe("accessibility history (real chromium)", () => {
  let browser: Browser;
  let server: Server;
  let baseUrl: string;
  let body = "";

  beforeAll(async () => {
    browser = await launchChromium();
    server = createServer((_request, response) => {
      response
        .writeHead(200, { "content-type": "text/html; charset=utf-8" })
        .end(`<!doctype html><html lang="en"><head><title>Page</title></head><body><main><h1>Title</h1>${body}</main></body></html>`);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await browser.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  const audit: AuditConfig = { ...DEFAULT_AUDIT_CONFIG, securityEnabled: false, performanceEnabled: false };

  async function run(html: string, runId: string, existingFindings: Finding[] = []): Promise<Finding[]> {
    body = html;
    const observations = await explore({ charter: "a11y", mode: "smoke", baseUrl, browser, routes: { include: ["/"] }, audit });
    const output = await runEngineLoop({
      runId,
      charter: "a11y",
      mode: "smoke",
      observations,
      existingBaselines: [],
      existingFindings,
      audit,
      judge: {
        clientFactory: () => {
          throw new Error("accessibility checks must not call a model");
        },
      },
    });
    return output.findings;
  }

  function ruleFinding(findings: Finding[], rule: string): Finding | undefined {
    return findings.find((finding) => finding.audit?.rule === rule);
  }

  it("reports a contrast failure that moved to another element of the same tag", async () => {
    const first = await run(`<p><span ${FAINT}>Alpha</span> <span>Beta</span></p>`, "run-1");

    const second = await run(`<p><span>Alpha</span> <span ${FAINT}>Beta</span></p>`, "run-2", first);

    expect(ruleFinding(second, "color-contrast")).toMatchObject({ status: "NEW", verdict: "REGRESSION", severity: "HIGH" });
  });

  it("reports five violations added to fifty-five", async () => {
    const first = await run(buttons(55), "run-1");

    const second = await run(buttons(60), "run-2", first);

    const grown = ruleFinding(second, "button-link-name-missing");
    expect(grown).toMatchObject({ status: "NEW", verdict: "REGRESSION", severity: "CRITICAL" });
    expect(grown?.audit?.elements).toHaveLength(60);
    expect(grown?.audit?.summary).toMatch(/^60 button/);
  });

  it.each([
    ["a greeting changes", `<p><span ${FAINT}>Good morning</span></p>`, `<p><span ${FAINT}>Good evening</span></p>`],
    [
      "an inline script token changes",
      `</main><div>Stray<script>window.token = "alpha"</script></div><div>`,
      `</main><div>Stray<script>window.token = "omega"</script></div><div>`,
    ],
    ["a list item's text changes", `</main><ul><li>Apples</li></ul><div>`, `</main><ul><li>Pears</li></ul><div>`],
    ["a notice is inserted before the content", `<div><button></button></div>`, `<div>Notice</div><div><button></button></div>`],
  ])("leaves dismissed violations dismissed when %s", async (_label, before, after) => {
    const first = await run(before, "run-1");
    const dismissed = first.map((finding): Finding => ({ ...finding, status: "DISMISSED" }));

    const second = await run(after, "run-2", dismissed);

    expect(dismissed.length).toBeGreaterThan(0);
    expect(second.map((finding) => [finding.audit?.rule, finding.status])).toEqual(dismissed.map((finding) => [finding.audit?.rule, "DISMISSED"]));
  });

  it.each([
    {
      move: "a contrast failure moves to the next section",
      rule: "color-contrast",
      before: `<section><span ${FAINT}>Alpha</span></section><section><span>Beta</span></section>`,
      after: `<section><span>Alpha</span></section><section><span ${FAINT}>Beta</span></section>`,
    },
    {
      move: "an unlabelled button moves to the next article",
      rule: "button-link-name-missing",
      before: `<article><button></button></article><article><button aria-label="Save"></button></article>`,
      after: `<article><button aria-label="Save"></button></article><article><button></button></article>`,
    },
    {
      move: "an unlabelled button moves to another numbered card",
      rule: "button-link-name-missing",
      before: `<div id="card-1"><button></button></div><div id="card-2"><button aria-label="Save"></button></div>`,
      after: `<div id="card-1"><button aria-label="Save"></button></div><div id="card-2"><button></button></div>`,
    },
  ])("reopens a dismissed violation when $move", async ({ rule, before, after }) => {
    const first = await run(before, "run-1");
    const dismissed = first.map((finding): Finding => ({ ...finding, status: "DISMISSED" }));

    const second = await run(after, "run-2", dismissed);

    expect(ruleFinding(second, rule)).toMatchObject({ status: "NEW", verdict: "REGRESSION" });
  });

  it('describes elements inside a form that has an input named "id"', async () => {
    const findings = await run(`<form><input name="id" aria-label="Id"><button></button></form>`, "run-1");

    const elements = ruleFinding(findings, "button-link-name-missing")?.audit?.elements;

    expect(elements).toEqual([expect.stringMatching(/^button @-\.[0-9a-f]{8}$/)]);
  });

  it("keeps a violation known when unrelated wrappers appear", async () => {
    const faint = `<p><span ${FAINT}>Alpha</span></p>`;
    const first = await run(faint, "run-1");

    const second = await run(`<div>Banner</div><div><div>${faint}</div></div>`, "run-2", first);

    expect(ruleFinding(second, "color-contrast")).toMatchObject({ status: "RECURRING", verdict: "KNOWN" });
  });
});
