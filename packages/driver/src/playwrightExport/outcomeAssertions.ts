import type { PageOutcome } from "@silly-rabbit/shared";
import { hasRecordedPlaceholder, recordedName } from "../exactLocator.js";
import { literal } from "./code.js";

function textLiteral(text: string): string {
  return hasRecordedPlaceholder(text) ? recordedName(text).toString() : literal(text);
}

interface OutcomeAssertionInput {
  outcome: PageOutcome;
  scope: string;
  index: number;
}

export function createOutcomeWriter(lastOutcomeIndex: number): (input: OutcomeAssertionInput) => string[] {
  const asserted = new Set<string>();
  return ({ outcome, scope, index }) => {
    const targets = [
      ...outcome.headings.map((heading) => `${scope}.getByRole("heading", { name: ${textLiteral(heading)} })`),
      ...outcome.texts.map((text) => `${scope}.getByText(${textLiteral(text)}, { exact: true })`),
    ].filter((target) => !asserted.has(target));
    targets.forEach((target) => asserted.add(target));
    const lines = targets.map((target) => `await expect(${target}.filter({ visible: true }).first()).toBeVisible();`);
    if (!outcome.hasAlert && (lines.length > 0 || index === lastOutcomeIndex)) {
      lines.push(`await expect(${scope}.getByRole("alert").filter({ hasText: /\\S/, visible: true })).toHaveCount(0);`);
    }
    return lines;
  };
}
