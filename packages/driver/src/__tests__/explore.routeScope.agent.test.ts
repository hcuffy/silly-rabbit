import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { AgentAction } from "@silly-rabbit/shared";
import type { BatchResult, CapturedObservation } from "@silly-rabbit/engine";
import type { Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { explore } from "../explore.js";
import { launchChromium } from "../launchChromium.js";

const PAGE = `<!doctype html><html lang="en"><head><title>t</title></head><body>
<h1 id="title">Home</h1>
<a href="#/admin/users">Hash admin</a>
<button onclick="history.pushState({}, '', '/admin/push'); render()">Push admin</button>
<a href="/admin/direct">Direct admin</a>
<button onclick="setTimeout(() => { location.hash = '#/admin/late'; }, 150)">Late admin</button>
<a href="#/reports">Reports</a>
<script>
  function render() {
    const route = location.hash.slice(1) || location.pathname;
    document.getElementById("title").textContent = route === "/" ? "Home" : "Screen " + route;
  }
  addEventListener("hashchange", render);
  render();
</script></body></html>`;

function click(name: string, role: "link" | "button"): AgentAction {
  return { kind: "click", target: { by: "role", role, value: name } };
}

describe("agent mode — routes.exclude covers in-page navigation", () => {
  let browser: Browser;
  let server: Server;
  let baseUrl: string;

  beforeAll(async () => {
    browser = await launchChromium();
    server = createServer((_request, response) => {
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(PAGE);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await browser.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  async function act(actions: AgentAction[], startUrl = `${baseUrl}/`) {
    let batch: BatchResult | undefined;
    const observations: CapturedObservation[] = await explore({
      charter: "agent scope",
      mode: "agent",
      baseUrl: startUrl,
      browser,
      routes: { exclude: ["/admin/**"] },
      agent: {
        drive: async (session) => {
          batch = await session.executeBatch(actions);
          await session.recordObservation();
        },
      },
    });
    return { statuses: batch?.outcomes.map((outcome) => outcome.status), observation: observations[0] };
  }

  it.each([
    ["a hash link", click("Hash admin", "link")],
    ["a pushState button", click("Push admin", "button")],
    ["a document link", click("Direct admin", "link")],
    ["a navigate action", { kind: "navigate", path: "/admin/direct" } as const],
  ])("blocks %s, returns to the previous page and skips the rest", async (_label, action) => {
    const { statuses, observation } = await act([action, click("Reports", "link")]);

    expect(statuses).toEqual(["blocked", "skipped"]);
    expect(observation?.url).toBe(`${baseUrl}/`);
    expect(observation?.ariaSnapshot).toContain("Home");
    expect(observation?.ariaSnapshot).not.toContain("Screen");
  });

  it("does not capture an excluded route reached shortly after an action", async () => {
    const { observation } = await act([click("Late admin", "button")]);

    expect(observation?.url).not.toContain("admin");
    expect(observation?.ariaSnapshot).not.toContain("Screen");
  });

  it("still follows an allowed hash route", async () => {
    const { statuses, observation } = await act([click("Reports", "link")]);

    expect(statuses).toEqual(["ok"]);
    expect(observation?.url).toBe(`${baseUrl}/#/reports`);
  });

  it("refuses to start on an excluded hash route", async () => {
    await expect(act([], `${baseUrl}/#/admin/home`)).rejects.toThrow(/excluded by routes\.exclude/);
  });
});
