import { redactSensitiveQueryValues } from "@silly-rabbit/engine";
import type { Locator, Page } from "playwright";
import type { Assertion, StepEvidence } from "./assertions.js";
import { readControlValue } from "./elementAssertions.js";
import { buildLocator } from "./locators.js";

const MAXIMUM_TEXT_LENGTH = 300;

function summarizeLines(text: string): string {
  const kept: string[] = [];
  let length = 0;
  for (const line of text.split("\n").map((entry) => entry.trim())) {
    if (line && length < MAXIMUM_TEXT_LENGTH) {
      kept.push(line);
      length += line.length;
    }
  }
  return JSON.stringify(kept.join(" | "));
}

async function describeControl(locator: Locator, assertion: Assertion): Promise<string> {
  if ("value" in assertion) {
    const isPassword = (await locator.getAttribute("type", { timeout: 1000 })) === "password";
    return isPassword ? "a password field with a different value" : `value ${JSON.stringify(await readControlValue(locator))}`;
  }
  const checked = await locator.isChecked({ timeout: 1000 }).catch(() => undefined);
  const enabled = (await locator.isEnabled({ timeout: 1000 })) ? "enabled" : "disabled";
  return checked === undefined ? enabled : `${checked ? "checked" : "unchecked"}, ${enabled}`;
}

export async function describeActualState(page: Page, assertion: Assertion, evidence: StepEvidence): Promise<string | undefined> {
  const url = redactSensitiveQueryValues(page.url());
  if ("axe" in assertion || "ai" in assertion) {
    return undefined;
  }
  if ("url" in assertion) {
    return `URL ${url}`;
  }
  const locator = evidence.locator && buildLocator(page, evidence.locator);
  if (locator && ("value" in assertion || "state" in assertion)) {
    return describeControl(locator, assertion);
  }
  if (locator && "count" in assertion) {
    return `${await locator.count()} matching elements at ${url}`;
  }
  if (locator && "notVisible" in assertion) {
    return `found ${summarizeLines((await locator.allInnerTexts()).join("\n"))} at ${url}`;
  }
  return `page at ${url} shows ${summarizeLines(await page.locator("body").innerText({ timeout: 1000 }))}`;
}
