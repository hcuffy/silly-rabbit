import type { PageOutcome } from "@silly-rabbit/shared";
import { literal } from "./code.js";

interface OutcomeAssertionInput {
  outcome: PageOutcome;
  scope: string;
  index: number;
}

export function createOutcomeWriter(lastOutcomeIndex: number): (input: OutcomeAssertionInput) => string[] {
  const asserted = new Set<string>();
  return ({ outcome, scope, index }) => {
    const targets = [
      ...outcome.headings.map((heading) => `${scope}.getByRole("heading", { name: ${literal(heading)}, exact: true })`),
      ...outcome.texts.map((text) => `${scope}.getByText(${literal(text)}, { exact: true })`),
    ].filter((target) => !asserted.has(target));
    targets.forEach((target) => asserted.add(target));
    const lines = targets.map((target) => `await expect(${target}.filter({ visible: true }).first()).toBeVisible();`);
    if (!outcome.hasAlert && (lines.length > 0 || index === lastOutcomeIndex)) {
      lines.push(`await expect(${scope}.getByRole("alert").filter({ hasText: /\\S/, visible: true })).toHaveCount(0);`);
    }
    return lines;
  };
}
