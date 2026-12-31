import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { Browser } from "playwright";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { explore } from "../explore.js";
import { launchChromium } from "../launchChromium.js";

const EXCLUDE = ["/admin/**"];

describe("explore — encoded, hash-routed and off-domain destinations", () => {
  let browser: Browser;
  let server: Server;
  let baseUrl: string;
  let offDomainUrl: string;
  let requested: string[] = [];

  function body(path: string): string {
    if (path === "/bang") {
      return `<h1>Bang</h1><script>location.hash = "#!/admin/panel";</script>`;
    }
    if (path === "/encoded-push") {
      return `<h1>Push</h1><script>history.pushState({}, "", "/%61dmin/pushed");</script>`;
    }
    if (path === "/off-link") {
      return `<h1>Start</h1><a href="${offDomainUrl}">Away</a>`;
    }
    if (path === "/off-script") {
      return `<h1>Start</h1><a href="#" onclick="location.href='${offDomainUrl}';return false">Away</a>`;
    }
    return `<h1>${path}</h1>`;
  }

  beforeAll(async () => {
    browser = await launchChromium();
    server = createServer((request, response) => {
      const path = new URL(request.url ?? "/", "http://placeholder").pathname;
      requested.push(`${request.headers.host?.split(":")[0]}${path}`);
      if (path === "/old") {
        response.writeHead(302, { location: "/%61dmin/secret" }).end();
      } else if (path === "/leaving") {
        response.writeHead(302, { location: offDomainUrl }).end();
      } else {
        response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(`<!doctype html><title>t</title>${body(path)}`);
      }
    });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const { port } = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${port}`;
    offDomainUrl = `http://localhost:${port}/away`;
  });

  beforeEach(() => {
    requested = [];
  });

  afterAll(async () => {
    await browser.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  const onlyLocalAddress = (url: string) =>
    new URL(url).hostname === "127.0.0.1" ? ({ allowed: true } as const) : ({ allowed: false, reason: "off domain" } as const);

  async function visit(include: string[]) {
    return explore({
      charter: "smoke check",
      mode: "smoke",
      routes: { include, exclude: EXCLUDE },
      baseUrl,
      browser,
      isNavigationAllowed: onlyLocalAddress,
    });
  }

  it("never requests an excluded route written with encoding or doubled slashes", async () => {
    const observations = await visit(["/%61dmin/secret", "//admin/secret", "/reports"]);

    expect(observations.map((observation) => observation.url)).toEqual([`${baseUrl}/`, `${baseUrl}/reports`]);
    expect(requested.filter((path) => path.includes("secret"))).toEqual([]);
  });

  it("skips excluded hash routes and still captures allowed ones", async () => {
    const observations = await visit(["/#!/admin/users", "/#/%61dmin/users", "/#/reports"]);

    expect(observations.map((observation) => observation.url)).toEqual([`${baseUrl}/`, `${baseUrl}/#/reports`]);
  });

  it.each(["/old", "/bang", "/encoded-push"])("drops %s once it ends on an excluded route", async (path) => {
    const observations = await visit([path]);

    expect(observations.map((observation) => observation.url)).toEqual([`${baseUrl}/`]);
  });

  it("records a redirect off the allowed domain as a failed route without loading the destination", async () => {
    const observations = await visit(["/leaving"]);

    expect(observations.map((observation) => [observation.url, observation.loadFailed ?? false])).toEqual([
      [`${baseUrl}/`, false],
      [`${baseUrl}/leaving`, true],
    ]);
    expect(requested).not.toContain("localhost/away");
  });

  it.each(["/off-link", "/off-script"])("never captures the off-domain destination clicked on %s", async (path) => {
    const observations = await explore({
      charter: "test the locations flow",
      mode: "charter",
      charterNav: { locationsPath: path },
      baseUrl,
      browser,
      isNavigationAllowed: onlyLocalAddress,
    });

    expect(observations.every((observation) => observation.url.startsWith(baseUrl))).toBe(true);
    expect(requested).not.toContain("localhost/away");
  });
});
