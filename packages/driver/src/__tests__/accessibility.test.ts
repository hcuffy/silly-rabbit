import { runEngineLoop, type AnthropicLike, type CapturedObservation } from "@silly-rabbit/engine";
import { DEFAULT_AUDIT_CONFIG, type AuditConfig, type Finding } from "@silly-rabbit/shared";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { explore } from "../explore.js";
import { launchChromium } from "../launchChromium.js";

const PIXEL = "data:image/gif;base64,R0lGODlhAQABAAAAACw=";

const ROOMY_CONTROLS = "a,button,input,select{display:block;min-width:30px;min-height:30px;margin:8px}";

const BROKEN = `<!doctype html><html><head><title>Broken</title><style>${ROOMY_CONTROLS}</style></head><body>
<main><h1>Broken</h1>
<img id="first" src="${PIXEL}"><img src="/two.png?token=a11y-secret"><img src="/three.png"><img src="/four.png">
<input type="text" name="nickname"><select name="size"><option>S</option></select><input type="checkbox">
<button></button><a href="/nowhere?session=a11y-secret"></a>
<div id="host"></div>
<script>document.getElementById("host").attachShadow({ mode: "open" }).innerHTML = "<button id='shadowed'></button>";</script>
</main></body></html>`;

const ACCESSIBLE = `<!doctype html><html lang="en"><head><title>Fine</title></head><body>
<main><h1>Fine</h1>
<img src="${PIXEL}" alt="A chart"><img src="${PIXEL}" alt=""><img src="${PIXEL}" role="presentation">
<svg width="16" height="16" aria-hidden="true"></svg><svg width="16" height="16"></svg>
<label for="a">Name</label><input id="a"><label>Size <select><option>S</option></select></label>
<input aria-label="Search"><input placeholder="City"><span id="l">Agree</span><input type="checkbox" aria-labelledby="l">
<input type="submit"><input type="button" value="Go"><button>Save</button><button aria-label="Close">×</button>
<a href="/home"><img src="${PIXEL}" alt="Home"></a><a name="anchor"></a>
<div style="display:none"><button></button><img src="${PIXEL}"></div>
<div aria-hidden="true"><a href="/x" tabindex="-1"></a></div>
</main></body></html>`;

function linkDocument(target: string): string {
  return `<!doctype html><html lang="en"><head><title>Links</title></head><body><main><h1>Links</h1><a href="${target}"></a></main></body></html>`;
}

const unusedJudge: AnthropicLike = {
  messages: {
    create: () => {
      throw new Error("accessibility checks must not call a model");
    },
  },
};

describe("passive accessibility checks (real chromium)", () => {
  let browser: Browser;
  let server: Server;
  let baseUrl: string;
  let fixed = false;
  let linkTarget: string | undefined;

  beforeAll(async () => {
    browser = await launchChromium();
    server = createServer((request, response) => {
      const linkPage = linkTarget ? linkDocument(linkTarget) : undefined;
      const body = linkPage ?? (request.url === "/fine" || fixed ? ACCESSIBLE : BROKEN);
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(body);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await browser.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  const onlyAccessibility: AuditConfig = { ...DEFAULT_AUDIT_CONFIG, securityEnabled: false, performanceEnabled: false };

  async function visit(include: string[], audit = onlyAccessibility): Promise<CapturedObservation[]> {
    return explore({ charter: "a11y", mode: "smoke", baseUrl, browser, routes: { include }, audit });
  }

  async function judgeRun(observations: CapturedObservation[], existingFindings: Finding[]) {
    return runEngineLoop({
      runId: "a11y-run",
      charter: "a11y",
      mode: "smoke",
      observations,
      existingBaselines: [],
      existingFindings,
      audit: onlyAccessibility,
      judge: { clientFactory: () => unusedJudge },
    });
  }

  function summaries(observation: CapturedObservation | undefined): Record<string, string> {
    return Object.fromEntries((observation?.auditSignals ?? []).map((signal) => [signal.rule, signal.summary]));
  }

  it("reports each problem type once per page, with a count and a few examples", async () => {
    const [observation] = await visit([]);
    const found = summaries(observation);

    expect(Object.keys(found).toSorted()).toEqual([
      "button-link-name-missing",
      "control-name-missing",
      "document-language-missing",
      "image-alt-missing",
    ]);
    expect(found["image-alt-missing"]).toMatch(/^4 image\(s\).*img\[id=first\]\[src=data:\], img\[src=\/two\.png\], img\[src=\/three\.png\]$/);
    expect(found["control-name-missing"]).toMatch(/^3 form control/);
    expect(found["button-link-name-missing"]).toMatch(/^3 button\(s\) or link\(s\).*button\[id=shadowed\]/);
    expect(JSON.stringify(found)).not.toContain("a11y-secret");
  });

  it.each([
    ["an absolute link", "https://bob:a11y-password@files.local/x", "https://files.local/x"],
    ["a protocol-relative link", "//bob:a11y-password@files.local/x", "http://files.local/x"],
    ["a user name alone", "ftp://a11y-password@files.local/x", "ftp://files.local/x"],
    ["an unreadable address", "https://bob:a11y-password@[files/x", ""],
  ])("keeps credentials in %s out of findings", async (_label, href, shown) => {
    linkTarget = href;

    const [observation] = await visit([]);
    linkTarget = undefined;

    const summary = summaries(observation)["button-link-name-missing"] ?? "";
    expect(summary).not.toContain("a11y-password");
    expect(summary).not.toContain("bob");
    expect(summary).toMatch(/^1 button/);
    expect(summary.endsWith(`: a[href=${shown}]`)).toBe(true);
  });

  it("reports a baselined page as new again once another element loses its name", async () => {
    linkTarget = "/one";
    const first = await judgeRun(await visit([]), []);
    const unchanged = await judgeRun(await visit([]), first.findings);
    linkTarget = '/one"></a><a href="/two';
    const grown = await judgeRun(await visit([]), unchanged.findings);
    linkTarget = undefined;

    expect(unchanged.findings.map((finding) => finding.status)).toEqual(["RECURRING"]);
    expect(grown.findings.map((finding) => [finding.status, finding.verdict])).toEqual([["NEW", "REGRESSION"]]);
    expect(grown.findings[0]?.audit?.summary).toMatch(/^2 button/);
  });

  it("reports nothing for named, decorative and hidden elements", async () => {
    const observations = await visit(["/fine"]);

    expect(summaries(observations.at(-1))).toEqual({});
  });

  it("can be switched off", async () => {
    const [observation] = await visit([], { ...onlyAccessibility, accessibilityEnabled: false });

    expect(observation?.auditSignals).toBeUndefined();
  });

  it("becomes ordinary findings that recur and then resolve, without a model", async () => {
    const first = await judgeRun(await visit([]), []);
    const second = await judgeRun(await visit([]), first.findings);
    fixed = true;
    const third = await judgeRun(await visit([]), second.findings);
    fixed = false;

    expect(first.findings.map((finding) => [finding.type, finding.status])).toEqual(Array(4).fill(["ACCESSIBILITY", "NEW"]));
    expect(second.findings.map((finding) => finding.status)).toEqual(Array(4).fill("RECURRING"));
    expect(third.findings.map((finding) => finding.status)).toEqual(Array(4).fill("RESOLVED"));
    expect(first.llmCallsUsed).toBe(0);
  });
});
