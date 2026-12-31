import { deriveFingerprint } from "@silly-rabbit/engine";
import type { Browser, Locator, Page } from "playwright";
import type { JourneyResult, Screen } from "./types.js";

interface JourneyStep {
  name: string;
  target: (page: Page) => Locator;
  value?: string;
  arrivesAt?: Screen;
}

const STEPS: readonly JourneyStep[] = [
  { name: "enter email", target: (page) => page.getByRole("textbox", { name: "Email" }), value: "shopper@fixture.invalid" },
  { name: "enter password", target: (page) => page.getByLabel("Password"), value: "fixture-only" },
  { name: "sign in", target: (page) => page.getByRole("button", { name: "Sign in" }), arrivesAt: "products" },
  {
    name: "add to cart",
    target: (page) => page.getByRole("listitem").filter({ hasText: "Blue mug" }).getByRole("button", { name: "Add to cart" }),
  },
  { name: "open cart", target: (page) => page.getByRole("link", { name: "Cart" }), arrivesAt: "cart" },
  { name: "start checkout", target: (page) => page.getByRole("link", { name: "Checkout" }), arrivesAt: "checkout" },
  { name: "place order", target: (page) => page.getByRole("button", { name: "Place order" }), arrivesAt: "confirmation" },
];

async function fingerprintOf(page: Page): Promise<string> {
  return deriveFingerprint(await page.locator("body").ariaSnapshot()).fingerprint;
}

async function performStep(page: Page, step: JourneyStep): Promise<boolean> {
  const target = step.target(page);
  if ((await target.count()) !== 1) {
    return false;
  }
  if (step.value === undefined) {
    await target.click();
    await page.waitForLoadState("load");
  } else {
    await target.fill(step.value);
  }
  return true;
}

export async function runJourney(browser: Browser, shopUrl: string): Promise<JourneyResult> {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await page.goto(`${shopUrl}/login`);
    const fingerprints: JourneyResult["fingerprints"] = { login: await fingerprintOf(page) };
    for (const step of STEPS) {
      if (!(await performStep(page, step))) {
        return { stoppedAt: step.name, fingerprints };
      }
      if (step.arrivesAt) {
        await page.waitForURL(`${shopUrl}/${step.arrivesAt}`);
        fingerprints[step.arrivesAt] = await fingerprintOf(page);
      }
    }
    return { fingerprints };
  } finally {
    await context.close();
  }
}
