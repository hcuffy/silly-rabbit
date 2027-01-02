import { literal } from "./code.js";
import type { ExportableSessionStep } from "./types.js";

const CONTAINER_SELECTOR = "li, tr, article, fieldset, section, [role='listitem'], [role='row'], [data-testid]";

interface TierInput {
  scope: string;
  step: ExportableSessionStep;
  options: string;
}

export function disambiguatedTiers({ scope, step, options }: TierInput): string[] {
  const { role = "", testId, containerLabel, matchIndex = step.nth } = step;
  const query = `getByRole(${literal(role)}, ${options})`;
  const byRole = `${scope}.${query}`;
  const tiers: string[] = [];
  if (testId !== undefined) {
    const marked = `[data-testid=${JSON.stringify(testId)}]`;
    tiers.push(`${byRole}.and(${scope}.locator(${literal(`${marked}, ${marked} *`)}))`);
  } else if (containerLabel !== undefined) {
    const labelled = `${scope}.getByText(${literal(containerLabel)}, { exact: true })`;
    const containers = `${scope}.locator(${literal(CONTAINER_SELECTOR)}).filter({ has: ${labelled} })`;
    tiers.push(`${containers}.filter({ hasNot: ${containers} }).${query}`);
  } else if (matchIndex !== undefined) {
    tiers.push(`${byRole}.nth(${matchIndex})`);
  }
  return tiers.length > 0 ? tiers : [byRole];
}
