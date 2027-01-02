import { DEFAULT_AUDIT_CONFIG, type AuditConfig } from "@silly-rabbit/shared";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { explore } from "../explore.js";
import { launchChromium } from "../launchChromium.js";

function page(body: string): string {
  return `<!doctype html><html lang="en"><head><title>Page</title></head><body>${body}</body></html>`;
}

const LOW_CONTRAST = `<p style="color:#bbb;background:#fff">Faint text</p>`;

const ROOMY_CONTROLS = "<style>a,button,input,select{display:block;min-width:30px;min-height:30px;margin:8px}</style>";

const SHADOW_SCRIPT = `document.getElementById("host").attachShadow({ mode: "open" }).innerHTML = "<button></button>"`;

const PAGES: Record<string, string> = {
  "/contrast": page(`<main><h1>Title</h1>${LOW_CONTRAST}</main>`),
  "/landmarks": page(`<h1>Title</h1><p>Content outside every landmark</p>`),
  "/overlap": page(
    `${ROOMY_CONTROLS}<main><h1>Title</h1><img src="/a.png"><input type="text"><select></select><button></button><a href="/x"></a></main>`,
  ),
  "/frames": page(`<main><h1>Title</h1><iframe title="Same origin" src="/framed"></iframe><iframe title="Other origin"></iframe></main>`),
  "/framed": page(`<input type="text" id="framed-field">`),
  "/foreign": page(`<button id="foreign-button"></button>`),
  "/shadow": page(`<main><h1>Title</h1><div id="host"></div></main><script>${SHADOW_SCRIPT}</script>`),
};

describe("axe-core accessibility rules (real chromium)", () => {
  let browser: Browser;
  let server: Server;
  let baseUrl: string;

  beforeAll(async () => {
    browser = await launchChromium();
    server = createServer((request, response) => {
      const { port } = server.address() as AddressInfo;
      const body = (PAGES[request.url ?? ""] ?? page("<main><h1>Home</h1></main>")).replace(
        '<iframe title="Other origin">',
        `<iframe title="Other origin" src="http://localhost:${port}/foreign">`,
      );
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

  async function summariesFor(route: string): Promise<Record<string, string>> {
    const observations = await explore({ charter: "a11y", mode: "smoke", baseUrl, browser, routes: { include: [route] }, audit });
    return Object.fromEntries((observations.at(-1)?.auditSignals ?? []).map((signal) => [signal.rule, signal.summary]));
  }

  it("reports low contrast text with its WCAG tags", async () => {
    const found = await summariesFor("/contrast");

    expect(Object.keys(found)).toEqual(["color-contrast"]);
    expect(found["color-contrast"]).toMatch(/^1 element\(s\): .*\[wcag2aa, wcag143\]: p$/);
  });

  it("reports missing landmarks", async () => {
    const found = await summariesFor("/landmarks");

    expect(Object.keys(found).toSorted()).toEqual(["landmark-one-main", "region"]);
  });

  it("does not repeat an element a custom rule already reported", async () => {
    const found = await summariesFor("/overlap");

    expect(Object.keys(found).toSorted()).toEqual(["button-link-name-missing", "control-name-missing", "image-alt-missing"]);
  });

  it("does not repeat a custom finding inside a shadow root", async () => {
    const found = await summariesFor("/shadow");

    expect(Object.keys(found)).toEqual(["button-link-name-missing"]);
  });

  it("checks same-origin and cross-origin iframes without page-level noise", async () => {
    const found = await summariesFor("/frames");

    expect(Object.keys(found).toSorted()).toEqual(["button-name", "label"]);
    expect(found["label"]).toContain("iframe > input[id=framed-field][type=text]");
    expect(found["button-name"]).toContain("iframe > button[id=foreign-button]");
  });
});
