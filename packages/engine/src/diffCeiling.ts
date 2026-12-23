import { boundPayload, type BoundedPayload } from "./payloadCeiling.js";

type LineCategory = "removed" | "added" | "context";

const CATEGORIES: LineCategory[] = ["removed", "added", "context"];

export interface BoundedDiff extends BoundedPayload {
  keptLinesByCategory: Record<LineCategory, number>;
  totalLinesByCategory: Record<LineCategory, number>;
}

function categorize(line: string): LineCategory {
  if (line.startsWith("-")) {
    return "removed";
  }
  if (line.startsWith("+")) {
    return "added";
  }
  return "context";
}

function lineCost(line: string): number {
  return line.length + 1;
}

function emptyCounts(): Record<LineCategory, number> {
  return { removed: 0, added: 0, context: 0 };
}

function buildNotice(kept: Record<LineCategory, number>, total: Record<LineCategory, number>, maxCharacters: number): string {
  return (
    `[TRUNCATED: payload ceiling ${maxCharacters} characters; kept ${kept.removed} of ${total.removed} removed lines, ` +
    `${kept.added} of ${total.added} added lines and ${kept.context} of ${total.context} context lines; ` +
    `the budget was split fairly so removed and added lines both survive.]`
  );
}

function allocateQuotas(demandByCategory: Record<LineCategory, number>, budget: number): Record<LineCategory, number> {
  const quotas = emptyCounts();
  const ascending = [...CATEGORIES].sort((first, second) => demandByCategory[first] - demandByCategory[second]);
  let remaining = budget;
  for (const [position, category] of ascending.entries()) {
    const fairShare = remaining / (ascending.length - position);
    quotas[category] = Math.min(demandByCategory[category], fairShare);
    remaining -= quotas[category];
  }
  return quotas;
}

export function boundDiffPayload(diffText: string, maxCharacters: number): BoundedDiff {
  const lines = diffText.split("\n");
  const totalLinesByCategory = emptyCounts();
  const demandByCategory = emptyCounts();
  for (const line of lines) {
    const category = categorize(line);
    totalLinesByCategory[category]++;
    demandByCategory[category] += lineCost(line);
  }

  if (diffText.length <= maxCharacters) {
    return {
      text: diffText,
      truncated: false,
      originalCharacters: diffText.length,
      keptCharacters: diffText.length,
      keptLinesByCategory: totalLinesByCategory,
      totalLinesByCategory,
    };
  }

  const worstCaseNotice = buildNotice(totalLinesByCategory, totalLinesByCategory, maxCharacters);
  const budget = maxCharacters - worstCaseNotice.length - 1;
  if (budget <= 0) {
    const hardBounded = boundPayload(diffText, maxCharacters);
    return { ...hardBounded, keptLinesByCategory: emptyCounts(), totalLinesByCategory };
  }

  const quotas = allocateQuotas(demandByCategory, budget);
  const usedByCategory = emptyCounts();
  const closedCategories = new Set<LineCategory>();
  const keptLinesByCategory = emptyCounts();
  const keptLines: string[] = [];
  for (const line of lines) {
    const category = categorize(line);
    if (closedCategories.has(category)) {
      continue;
    }
    if (usedByCategory[category] + lineCost(line) > quotas[category]) {
      closedCategories.add(category);
      continue;
    }
    usedByCategory[category] += lineCost(line);
    keptLinesByCategory[category]++;
    keptLines.push(line);
  }

  const keptBody = keptLines.join("\n");
  const text = `${keptBody}\n${buildNotice(keptLinesByCategory, totalLinesByCategory, maxCharacters)}`;
  return { text, truncated: true, originalCharacters: diffText.length, keptCharacters: keptBody.length, keptLinesByCategory, totalLinesByCategory };
}
