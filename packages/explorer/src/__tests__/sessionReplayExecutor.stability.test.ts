import type { Finding, SessionRecordingStep } from "@silly-rabbit/shared";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createPageReset, createSectionRelocator } from "../pageReset.js";
import { locateSection } from "../sectionLocate.js";
import { executeSessionReplayStep, type SessionReplayStepInput } from "../sessionReplayExecutor.js";

const ORIGIN = "https://shop.invalid";

const click = (accessibleName: string, extra: Partial<SessionRecordingStep> = {}): SessionRecordingStep => ({
  action: "click",
  selectorStrategy: "role",
  role: "button",
  accessibleName,
  timestampOffsetMs: 0,
  ...extra,
});

describe("session replay tolerates what legitimately changes, real chromium", () => {
  let browser: Browser;
  let page: Page;
  let markup = "";

  beforeAll(async () => {
    browser = await chromium.launch();
  });

  afterAll(async () => {
    await browser.close();
  });

  beforeEach(async () => {
    markup = "";
    page = await browser.newPage();
    await page.route(`${ORIGIN}/**`, (route) => route.fulfill({ contentType: "text/html", body: markup }));
  });

  async function open(body: string, path = "/"): Promise<void> {
    markup = body;
    await page.goto(`${ORIGIN}${path}`);
  }

  function replay(step: SessionRecordingStep, overrides: Partial<SessionReplayStepInput> = {}) {
    return executeSessionReplayStep({
      page,
      step,
      runId: "run-1",
      charter: "charter",
      judge: {
        clientFactory: () => {
          throw new Error("no judge");
        },
      },
      targetTimeoutMs: 500,
      getBaseline: () => Promise.resolve(undefined),
      getExistingFinding: () => Promise.resolve(undefined),
      ...overrides,
    });
  }

  it.each([{ containerLabel: "Apple" }, { testId: "apple-row" }])(
    "does not click the only remaining row when the recorded one is gone: %o",
    async (context) => {
      await open(`<ul><li data-testid="pear-row"><span>Pear</span><button onclick="document.title='Pear'">Add to cart</button></li></ul>`);

      const result = await replay(click("Add to cart", { matchIndex: 1, matchCount: 3, ...context }));

      expect(result.status).toBe("drift");
      expect(await page.title()).toBe("");
    },
  );

  it.each([
    { reason: "redacted text", body: "<p>Key sk-live-value</p>", headings: [], texts: ["Key [REDACTED]"] },
    { reason: "an icon glyph heading", body: `<style>h1::before{content:"\\e939"}</style><h1>Orders</h1>`, headings: ["Orders"], texts: [] },
    { reason: "a new record id and date", body: "<p>Order #800982 on 2027-01-02</p>", headings: [], texts: ["Order #<ID> on <DATE>"] },
  ])("passes an unchanged page with $reason", async ({ body, headings, texts }) => {
    await open(`${body}<button>Go</button>`);

    const result = await replay(click("Go", { outcome: { headings, texts, hasAlert: false } }));

    expect(result.status).toBe("executed");
  });

  it("gives different outcome mismatches different signatures", async () => {
    await open("<button>Go</button>");
    const mismatch = async (text: string): Promise<string | undefined> =>
      (await replay(click("Go", { outcome: { headings: [], texts: [text], hasAlert: false } }))).findings[0]?.dedupKey;

    expect(await mismatch("Saved")).not.toBe(await mismatch("Sent"));
  });

  it("learns a baseline despite a dismissed console error", async () => {
    await open(`<h1>Cart</h1><button onclick="console.error('known noise')">Go</button>`);

    const result = await replay(click("Go"), {
      getExistingFinding: () => Promise.resolve({ status: "DISMISSED", runId: "old", evidence: {} } as Finding),
    });

    expect(result.newBaseline).toBeDefined();
  });

  it.each([
    { reason: "a new record id", from: "/new", to: "/orders/800982", recorded: "/orders/766086", status: "executed" },
    { reason: "a redacted segment", from: "/new", to: "/users/ann/edit", recorded: "/users/[REDACTED]/edit", status: "executed" },
    { reason: "a new long id in the query", from: "/new", to: "/view?order=800982", recorded: "/view?order=766086", status: "executed" },
    { reason: "another query value", from: "/new", to: "/list?page=1", recorded: "/list?page=2", status: "drift" },
    { reason: "another path under redaction", from: "/new", to: "/error", recorded: "/users/[REDACTED]/edit", status: "drift" },
    { reason: "another path", from: "/new", to: "/error", recorded: "/orders/766086", status: "drift" },
  ])("compares navigation targets with $reason", async ({ from, to, recorded, status }) => {
    await open(`<button onclick="location.href='${to}'">Create</button>`, from);

    await replay(click("Create"));
    const result = await replay({ action: "navigate", selectorStrategy: "css", value: `${ORIGIN}${recorded}`, timestampOffsetMs: 100 });

    expect(result.status).toBe(status);
  });

  it("re-opens a section without its own URL after resetting the page", async () => {
    await open(`<button onclick="document.querySelector('main').innerHTML='<h1>Settings</h1>'">Settings</button><main><h1>Home</h1></main>`);
    const located = await locateSection(page, "settings");
    const relocateSection = createSectionRelocator({ page, landingUrl: `${ORIGIN}/`, located: located!, options: {} });
    const reset = createPageReset(page, { relocateSection });

    await reset();
    await reset();

    expect(await page.getByRole("heading").innerText()).toBe("Settings");
  });

  it("does not click the only remaining card when the recorded label was redacted", async () => {
    await open(`<ul><li><span>Visa 1111</span><button onclick="document.title='removed'">Use card</button></li></ul>`);

    const result = await replay(click("Use card", { matchIndex: 1, matchCount: 3, containerLabel: "Card [REDACTED]" }));

    expect(result.status).toBe("drift");
    expect(await page.title()).toBe("");
  });

  it.each([{ containerLabel: "Card [REDACTED]" }, { containerLabel: undefined }])(
    "does not trust a test id shared by every row when the label is $containerLabel",
    async ({ containerLabel }) => {
      await open(`<ul><li data-testid="card-row"><button onclick="document.title='removed'">Use card</button></li></ul>`);

      const result = await replay(click("Use card", { matchIndex: 1, matchCount: 2, testId: "card-row", containerLabel }));

      expect(result.status).toBe("drift");
      expect(await page.title()).toBe("");
    },
  );

  it.each([
    { from: "/list?page=1", recorded: "/list?page=2" },
    { from: "/orders/1", recorded: "/orders/2" },
    { from: "/app#a", recorded: "/app#b" },
  ])("reports a dead link from $from to $recorded", async ({ from, recorded }) => {
    await open(`<button>Next</button>`, from);

    await replay(click("Next"));
    const result = await replay({ action: "navigate", selectorStrategy: "css", value: `${ORIGIN}${recorded}`, timestampOffsetMs: 100 });

    expect(result.status).toBe("drift");
  });

  it.each(["#", "javascript:void(0)"])("re-opens a section behind a placeholder link %s after a reset", async (href) => {
    const script = "document.querySelector('main').innerHTML='<h1>Settings</h1>'";
    await open(`<a href="${href}" onclick="${script}">Settings</a><main><h1>Home</h1></main>`);
    const options = {
      onBeforeNavigate: (url: string) => {
        expect(new URL(url).origin).toBe(ORIGIN);
      },
    };
    const located = await locateSection(page, "settings", options);
    const relocateSection = createSectionRelocator({ page, landingUrl: `${ORIGIN}/`, located: located!, options });
    const reset = createPageReset(page, { relocateSection });

    await reset();
    await reset();

    expect(await page.getByRole("heading").innerText()).toBe("Settings");
  });
});
