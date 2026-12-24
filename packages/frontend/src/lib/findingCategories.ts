import type { Finding } from "@silly-rabbit/shared";

export const FINDING_CATEGORY_FILTERS = ["ALL", "SECURITY", "PERFORMANCE", "OTHER"] as const;

export type FindingCategoryFilter = (typeof FINDING_CATEGORY_FILTERS)[number];

export type FindingCategoryCounts = Record<FindingCategoryFilter, number>;

function categoryOf(finding: Finding): Exclude<FindingCategoryFilter, "ALL"> {
  if (finding.type === "SECURITY" || finding.type === "PERFORMANCE") {
    return finding.type;
  }
  return "OTHER";
}

export function countFindingsByCategory(findings: readonly Finding[]): FindingCategoryCounts {
  const counts: FindingCategoryCounts = { ALL: findings.length, SECURITY: 0, PERFORMANCE: 0, OTHER: 0 };
  for (const finding of findings) {
    counts[categoryOf(finding)] += 1;
  }
  return counts;
}

export function filterFindingsByCategory(findings: readonly Finding[], filter: FindingCategoryFilter): Finding[] {
  return filter === "ALL" ? [...findings] : findings.filter((finding) => categoryOf(finding) === filter);
}
