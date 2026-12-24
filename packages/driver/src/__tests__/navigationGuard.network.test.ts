import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { buildNavigationAllowedCheck, parseProductionUrlPatterns } from "@silly-rabbit/shared";
import type { Browser, BrowserContext, Page } from "playwright";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { launchChromium } from "../launchChromium.js";
import { installNavigationGuard } from "../navigationGuard.js";

describe("installNavigationGuard over real HTTP redirects and popups", () => {
  let server: Server;
  let browser: Browser;
  let context: BrowserContext;
  let page: Page;
  let port: number;
  let requestedHosts: string[] = [];

  beforeAll(async () => {
    server = createServer((request, response) => {
      const { pathname, searchParams } = new URL(request.url ?? "/", "http://local");
      requestedHosts.push(`${request.headers.host?.split(":")[0]}${pathname}`);
      const destination = searchParams.get("to");
      if (pathname === "/redirect" && destination) {
        response.writeHead(302, { location: destination }).end();
        return;
      }
      response.writeHead(200, { "content-type": "text/html" }).end("<h1>Landed</h1>");
    });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    port = (server.address() as AddressInfo).port;
  });

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  beforeEach(async () => {
    browser = await launchChromium();
    context = await browser.newContext();
    page = await context.newPage();
    requestedHosts = [];
  });

  afterEach(async () => {
    await browser.close();
  });

  const allowedUrl = (path: string): string => `http://127.0.0.1:${port}${path}`;
  const forbiddenUrl = (path: string): string => `http://localhost:${port}${path}`;
  const redirectTo = (destination: string): string => allowedUrl(`/redirect?to=${encodeURIComponent(destination)}`);

  async function guard(allowedDomains: string[], productionPatterns = ""): Promise<void> {
    await installNavigationGuard(page, {
      isNavigationAllowed: buildNavigationAllowedCheck(allowedDomains, parseProductionUrlPatterns(productionPatterns)),
    });
    await page.goto(allowedUrl("/start"));
  }

  async function openPopup(url: string, action: "window.open" | "target=_blank"): Promise<void> {
    const opened = context.waitForEvent("page");
    if (action === "window.open") {
      await page.evaluate((target) => void window.open(target), url);
    } else {
      await page.setContent(`<a target="_blank" href="${url}">open</a>`);
      await page.getByRole("link", { name: "open" }).click();
    }
    await (await opened).waitForLoadState().catch(() => undefined);
    await page.waitForTimeout(300);
  }

  it("blocks a redirect to a host off the allowlist before it reaches the server", async () => {
    await guard([`127.0.0.1:${port}`]);

    await expect(page.goto(redirectTo(forbiddenUrl("/secret")))).rejects.toThrow("ERR_BLOCKED_BY_CLIENT");

    expect(requestedHosts).not.toContain("localhost/secret");
  });

  it("blocks a redirect to an allowlisted production host", async () => {
    await guard([`127.0.0.1:${port}`, `localhost:${port}`], "localhost");

    await expect(page.goto(redirectTo(forbiddenUrl("/secret")))).rejects.toThrow("ERR_BLOCKED_BY_CLIENT");

    expect(requestedHosts).not.toContain("localhost/secret");
  });

  it("follows a redirect that stays on allowed hosts", async () => {
    await guard([`127.0.0.1:${port}`]);

    await page.goto(redirectTo(allowedUrl("/next")));

    expect(page.url()).toBe(allowedUrl("/next"));
  });

  it.each(["window.open", "target=_blank"] as const)("blocks a popup opened by %s to a disallowed host", async (action) => {
    await guard([`127.0.0.1:${port}`]);

    await openPopup(forbiddenUrl("/popup"), action);

    expect(requestedHosts).not.toContain("localhost/popup");
  });

  it("blocks a popup whose redirect leads to a production host", async () => {
    await guard([`127.0.0.1:${port}`, `localhost:${port}`], "localhost");

    await openPopup(redirectTo(forbiddenUrl("/popup")), "window.open");

    expect(requestedHosts).toContain("127.0.0.1/redirect");
    expect(requestedHosts).not.toContain("localhost/popup");
  });
});
