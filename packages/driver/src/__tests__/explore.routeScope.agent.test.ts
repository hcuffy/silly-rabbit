import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { AgentAction } from "@silly-rabbit/shared";
import type { AgentObservation, AgentPageSession, BatchResult, CapturedObservation, EndStateVerification } from "@silly-rabbit/engine";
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
<button onclick="setTimeout(() => { location.hash = '#/admin/slow'; }, 2500)">Slow admin</button>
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

  async function drive(script: (session: AgentPageSession) => Promise<void>) {
    const steps: { observation: CapturedObservation; blocked: string[] }[] = [];
    await explore({
      charter: "agent scope",
      mode: "agent",
      baseUrl: `${baseUrl}/`,
      browser,
      routes: { exclude: ["/admin/**"] },
      onObservation: (observation, _index, context) => {
        steps.push({ observation, blocked: context.blockedActions.map((action) => action.description) });
      },
      agent: { drive: script },
    });
    return steps;
  }

  async function landLate(session: AgentPageSession): Promise<BatchResult> {
    const batch = await session.executeBatch([click("Slow admin", "button")]);
    await new Promise((resolve) => setTimeout(resolve, 2800));
    return batch;
  }

  it("reports a landing just after the action as blocked", async () => {
    let batch: BatchResult | undefined;
    const steps = await drive(async (session) => {
      batch = await session.executeBatch([click("Late admin", "button")]);
      await session.recordObservation();
    });

    expect(batch?.outcomes.map((outcome) => outcome.status)).toEqual(["blocked"]);
    expect(steps[0]?.blocked).toHaveLength(1);
    expect(steps[0]?.observation.url).toBe(`${baseUrl}/`);
  });

  it("does not record an excluded route reached after the batch settled, and reports the action as blocked", async () => {
    let batch: BatchResult | undefined;
    const steps = await drive(async (session) => {
      batch = await landLate(session);
      await session.recordObservation();
    });

    expect(steps[0]?.observation.url).toBe(`${baseUrl}/`);
    expect(steps[0]?.observation.ariaSnapshot).not.toContain("Screen");
    expect(steps[0]?.blocked).toEqual([expect.stringContaining("Slow admin")]);
    expect(batch?.outcomes.map((outcome) => outcome.status)).toEqual(["blocked"]);
  }, 30_000);

  it("does not hand an excluded route to the model on the next observation", async () => {
    let seen: AgentObservation[] = [];
    const steps = await drive(async (session) => {
      await landLate(session);
      seen = [await session.observe({ includeScreenshot: false }), await session.observe({ includeScreenshot: true })];
      await session.recordObservation();
    });

    for (const observation of seen) {
      expect(observation.url).toBe(`${baseUrl}/`);
      expect(observation.aria.text).not.toContain("Screen");
      expect(observation.notice).toContain("Slow admin");
    }
    expect(steps[0]?.blocked).toEqual([expect.stringContaining("Slow admin")]);
  }, 30_000);

  it("runs the next batch on the previous page when the model was still thinking as the page moved", async () => {
    let batch: BatchResult | undefined;
    let notice: string | undefined;
    const steps = await drive(async (session) => {
      await landLate(session);
      batch = await session.executeBatch([click("Reports", "link")]);
      await session.recordObservation();
      notice = (await session.observe({ includeScreenshot: false })).notice;
    });

    expect(batch?.outcomes.map((outcome) => outcome.status)).toEqual(["ok"]);
    expect(steps[0]?.observation.url).toBe(`${baseUrl}/#/reports`);
    expect(steps[0]?.blocked).toEqual([expect.stringContaining("Slow admin")]);
    expect(notice).toContain("Slow admin");
  }, 30_000);

  it("does not verify the end state against an excluded route", async () => {
    let verification: EndStateVerification | undefined;
    await drive(async (session) => {
      await landLate(session);
      verification = await session.verifyEndState({ textVisible: "Screen /admin/slow" });
    });

    expect(verification?.verified).toBe(false);
    expect(verification?.notes.join(" ")).toContain("Slow admin");
  }, 30_000);

  it("still follows an allowed hash route", async () => {
    const { statuses, observation } = await act([click("Reports", "link")]);

    expect(statuses).toEqual(["ok"]);
    expect(observation?.url).toBe(`${baseUrl}/#/reports`);
  });

  it("refuses to start on an excluded hash route", async () => {
    await expect(act([], `${baseUrl}/#/admin/home`)).rejects.toThrow(/excluded by routes\.exclude/);
  });
});
