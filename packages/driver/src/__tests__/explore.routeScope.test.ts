import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { explore } from "../explore.js";
import { launchChromium } from "../launchChromium.js";

const EXCLUDE = ["/admin/**"];

function html(body: string): string {
  return `<!doctype html><html><head><title>t</title></head><body>${body}</body></html>`;
}

describe("explore — routes.exclude also covers redirects and page-initiated navigation", () => {
  let browser: Browser;
  let server: Server;
  let baseUrl: string;
  let requestedPaths: string[];

  beforeAll(async () => {
    browser = await launchChromium();
    server = createServer((request, response) => {
      const pathname = new URL(request.url ?? "/", "http://placeholder").pathname;
      requestedPaths.push(pathname);
      if (pathname === "/old") {
        response.writeHead(302, { location: "/admin/secret" }).end();
      } else if (pathname === "/spa") {
        response.writeHead(200, { "content-type": "text/html" }).end(html(`<h1>Spa</h1><script>location.hash = "#/admin/panel";</script>`));
      } else if (pathname === "/jsnav") {
        response.writeHead(200, { "content-type": "text/html" }).end(html(`<h1>Jsnav</h1><script>location.href = "/admin/direct";</script>`));
      } else if (pathname === "/with-link") {
        response.writeHead(200, { "content-type": "text/html" }).end(html(`<h1>Links</h1><a href="/old">Old</a>`));
      } else {
        response.writeHead(200, { "content-type": "text/html" }).end(html(`<h1>${pathname}</h1>`));
      }
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await browser.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  async function visit(include: string[], exclude: string[]): Promise<string[]> {
    requestedPaths = [];
    const observations = await explore({
      charter: "smoke check",
      mode: "smoke",
      routes: { include, exclude },
      baseUrl,
      browser,
    });
    return observations.map((observation) => observation.url);
  }

  it("control: without exclusions the redirect and the hash change are really followed", async () => {
    const visited = await visit(["/old", "/spa"], []);

    expect(visited).toEqual([`${baseUrl}/`, `${baseUrl}/admin/secret`, `${baseUrl}/spa#/admin/panel`]);
  });

  it("a server redirect into an excluded route is not captured, even though Chromium still fetches the redirect hop", async () => {
    const visited = await visit(["/old"], EXCLUDE);

    expect(visited).toEqual([`${baseUrl}/`]);
  });

  it("a page-initiated navigation into an excluded route is aborted before it is requested and its error page is not captured", async () => {
    const visited = await visit(["/jsnav"], EXCLUDE);

    expect(visited).toEqual([`${baseUrl}/`]);
    expect(requestedPaths).not.toContain("/admin/direct");
  });

  it("a JS-driven hash change into an excluded route is dropped instead of captured", async () => {
    const visited = await visit(["/spa"], EXCLUDE);

    expect(visited).toEqual([`${baseUrl}/`]);
  });

  it("a clicked link whose target redirects into an excluded route is not captured", async () => {
    const visited = await explore({
      charter: "test the locations flow",
      mode: "charter",
      charterNav: { locationsPath: "/with-link" },
      routes: { exclude: EXCLUDE },
      baseUrl,
      browser,
    });

    expect(visited.map((observation) => observation.url)).toEqual([`${baseUrl}/with-link`]);
  });

  it("fails loudly when the only route redirects into an excluded one", async () => {
    await expect(
      explore({
        charter: "smoke check",
        mode: "smoke",
        routes: { exclude: ["/", "/admin/**"] },
        baseUrl: `${baseUrl}/old`,
        browser,
      }),
    ).rejects.toThrow(/excluded by routes\.exclude/);
  });
});
