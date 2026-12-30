import type { Finding } from "@silly-rabbit/shared";
import { computeDedupKey } from "../dedup.js";
import type { CapturedObservation } from "../types.js";

const MAX_LISTED_ROUTES = 5;

interface HeaderDifference {
  summary: string;
  routes: Set<string>;
}

export interface HeaderCoverage {
  differencesByDedupKey: Map<string, HeaderDifference>;
  checkedRoutes: Set<string>;
}

export function readHeaderCoverage(observations: readonly CapturedObservation[]): HeaderCoverage {
  const differencesByDedupKey = new Map<string, HeaderDifference>();
  for (const signal of observations.flatMap((observation) => observation.auditSignals ?? [])) {
    if (signal.route === undefined) {
      continue;
    }
    const dedupKey = computeDedupKey({ screenId: "", type: signal.category, evidence: {}, maskedSignature: signal.signature });
    const difference = differencesByDedupKey.get(dedupKey) ?? { summary: signal.summary, routes: new Set<string>() };
    difference.routes.add(signal.route);
    differencesByDedupKey.set(dedupKey, difference);
  }
  return { differencesByDedupKey, checkedRoutes: new Set(observations.flatMap((observation) => observation.headerCheckedRoutes ?? [])) };
}

function listPaths(origin: string, routes: readonly string[]): string {
  const listed = routes.slice(0, MAX_LISTED_ROUTES).map((route) => route.slice(origin.length));
  const hidden = routes.length - listed.length;
  return `${listed.join(", ")}${hidden > 0 ? ` and ${hidden} more` : ""}`;
}

export function withAffectedRoutes(finding: Finding, coverage: HeaderCoverage, prior: Finding | undefined): Finding {
  const difference = coverage.differencesByDedupKey.get(finding.dedupKey);
  if (!difference || !finding.audit || finding.status === "DISMISSED") {
    return finding;
  }
  const carriedOver = prior?.status === "RESOLVED" ? [] : (prior?.audit?.routes ?? []).filter((route) => !coverage.checkedRoutes.has(route));
  const routes = [...new Set([...difference.routes, ...carriedOver])].toSorted();
  const { origin } = finding.audit;
  const differsBetweenRoutes = [...coverage.checkedRoutes].some((route) => route.startsWith(`${origin}/`) && !routes.includes(route));
  const summary = differsBetweenRoutes ? `${difference.summary} (differs between routes; affects ${listPaths(origin, routes)})` : difference.summary;
  return { ...finding, audit: { ...finding.audit, summary, routes } };
}
