import type { PageOutcome } from "@silly-rabbit/shared";
import type { FrameLocator, Locator, Page } from "playwright";

export const REPLAY_OUTCOME_TIMEOUT_MS = 5000;

async function isShown(locator: Locator, timeoutMs: number): Promise<boolean> {
  return locator
    .filter({ visible: true })
    .first()
    .waitFor({ state: "visible", timeout: timeoutMs })
    .then(() => true)
    .catch(() => false);
}

export async function findOutcomeMismatches(page: Page, outcome: PageOutcome, timeoutMs: number): Promise<string[]> {
  const scope = (outcome.frameSelectors ?? []).reduce<Page | FrameLocator>((current, selector) => current.frameLocator(selector), page);
  const expectations = [
    ...outcome.headings.map((heading) => ({
      label: `heading "${heading}"`,
      locator: scope.getByRole("heading", { name: heading, exact: true }),
    })),
    ...outcome.texts.map((text) => ({ label: `text "${text}"`, locator: scope.getByText(text, { exact: true }) })),
  ];
  const shown = await Promise.all(expectations.map((expectation) => isShown(expectation.locator, timeoutMs)));
  const mismatches = expectations.filter((_expectation, index) => !shown[index]).map((expectation) => `${expectation.label} is missing`);
  if (!outcome.hasAlert && (await scope.getByRole("alert").filter({ hasText: /\S/, visible: true }).count()) > 0) {
    mismatches.push("an unrecorded alert is shown");
  }
  return mismatches;
}
