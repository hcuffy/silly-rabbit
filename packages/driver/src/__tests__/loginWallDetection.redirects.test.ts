import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { Browser, BrowserContext, Page } from "playwright";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assessPageAuthentication, establishAuthenticatedSession } from "../authentication.js";
import { launchChromium } from "../launchChromium.js";
import { detectLoginWall } from "../loginWallDetection.js";

const storedLogin = { capturedAt: new Date("2026-01-02T03:04:05.000Z") };

const APP_HTML = "<html><body><h1>App</h1></body></html>";
const PASSWORD_HTML = '<html><body><input type="email" /><input type="password" /></body></html>';

async function listen(server: Server): Promise<number> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return (server.address() as AddressInfo).port;
}

describe("a different origin is only a login wall when the destination looks like one", () => {
  let browser: Browser;
  let context: BrowserContext;
  let page: Page;
  let destinationServer: Server;
  let sourceServer: Server;
  let sourceOrigin: string;
  let destinationOrigin: string;

  beforeAll(async () => {
    browser = await launchChromium();
    destinationServer = createServer((request, response) => {
      response.writeHead(200, { "content-type": "text/html" });
      const path = new URL(request.url ?? "/", "http://localhost").pathname;
      response.end(path === "/idp-form" ? PASSWORD_HTML : APP_HTML);
    });
    const destinationPort = await listen(destinationServer);
    destinationOrigin = `http://localhost:${destinationPort}`;
    sourceServer = createServer((request, response) => {
      const path = new URL(request.url ?? "/", "http://localhost").pathname;
      response.writeHead(302, { location: `${destinationOrigin}${path}` });
      response.end();
    });
    sourceOrigin = `http://127.0.0.1:${await listen(sourceServer)}`;
  });

  afterAll(async () => {
    await browser.close();
    destinationServer.closeAllConnections();
    sourceServer.closeAllConnections();
    destinationServer.close();
    sourceServer.close();
  });

  beforeEach(async () => {
    context = await browser.newContext();
    page = await context.newPage();
  });

  afterEach(async () => {
    await context.close();
  });

  it("http → https on the same host is not a login wall", async () => {
    await page.route("https://app.test/dashboard", (route) => route.fulfill({ contentType: "text/html", body: APP_HTML }));
    await page.goto("https://app.test/dashboard");

    const detection = await detectLoginWall(page, { requestedUrl: "http://app.test/dashboard" });
    const outcome = await assessPageAuthentication({ page, requestedUrl: "http://app.test/dashboard", storedLogin });

    expect(detection.detected).toBe(false);
    expect(outcome).toMatchObject({ loginStatus: "authenticated", method: "storage_state" });
  });

  it("a real cross-origin redirect to an ordinary page (apex → www analogue) stays authenticated", async () => {
    const outcome = await establishAuthenticatedSession({ page, targetUrl: `${sourceOrigin}/dashboard`, storedLogin });

    expect(page.url()).toBe(`${destinationOrigin}/dashboard`);
    expect(outcome).toMatchObject({ loginStatus: "authenticated", method: "storage_state" });
  });

  it("a cross-origin redirect to a login-like path is a login wall", async () => {
    const outcome = await establishAuthenticatedSession({ page, targetUrl: `${sourceOrigin}/oauth/authorize` });

    expect(outcome.loginStatus).toBe("unauthenticated");
    expect(outcome.detail).toContain("/oauth/authorize");
  });

  it("a cross-origin redirect to a page with a login form is a login wall", async () => {
    const outcome = await establishAuthenticatedSession({ page, targetUrl: `${sourceOrigin}/idp-form` });

    expect(outcome.loginStatus).toBe("unauthenticated");
    expect(outcome.detail).toContain("login form");
  });
});
