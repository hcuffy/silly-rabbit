import { findingRunIds, type Finding } from "@silly-rabbit/shared";
import { LONG_HEX, UUID } from "./mask.js";

export interface Sighting {
  runId: string;
  seenAt: Date;
  evidence: Finding["evidence"];
  audit?: Finding["audit"];
  severity?: Finding["severity"];
  isPartialRender?: boolean;
}

export function addOccurrence(finding: Finding, runId: string): Finding {
  const runIds = findingRunIds(finding);
  return { ...finding, runIds: runIds.includes(runId) ? runIds : [...runIds, runId] };
}

interface ElementKey {
  shape: string;
  content: string | undefined;
  position: string | undefined;
}

export function toStableElement(element: string): string {
  return element.replace(UUID, "#").replace(LONG_HEX, "#").replace(/\d+/g, "#");
}

type ElementMatcher = (known: ElementKey, current: ElementKey) => boolean;

function toElementKey(element: string): ElementKey {
  const [, described = element, content, position] = /^(.*) @([0-9a-f]{8}|-)\.([0-9a-f]{8})$/.exec(element) ?? [];
  const shape = toStableElement(described);
  return { shape, content: content === "-" ? undefined : content, position };
}

const isExactElement: ElementMatcher = (known, current) =>
  known.shape === current.shape && known.content === current.content && known.position === current.position;

const isSameElement: ElementMatcher = (known, current) => {
  const isLegacy = known.position === undefined || current.position === undefined;
  const isSameContent = known.content !== undefined && known.content === current.content;
  return known.shape === current.shape && (isLegacy || isSameContent || known.position === current.position);
};

function unknownElements(known: readonly string[], current: readonly string[]): string[] {
  const knownKeys = known.map(toElementKey);
  const currentKeys = current.map(toElementKey);
  const owners = new Map<number, number>();
  const claim = (currentIndex: number, isMatch: ElementMatcher, visited: Set<number>): boolean =>
    knownKeys.some((knownKey, knownIndex) => {
      if (visited.has(knownIndex) || !isMatch(knownKey, currentKeys[currentIndex]!)) {
        return false;
      }
      visited.add(knownIndex);
      const owner = owners.get(knownIndex);
      if (owner !== undefined && !claim(owner, isMatch, visited)) {
        return false;
      }
      owners.set(knownIndex, currentIndex);
      return true;
    });
  const matched = new Set<number>();
  for (const isMatch of [isExactElement, isSameElement]) {
    currentKeys.forEach((_key, index) => {
      if (!matched.has(index) && claim(index, isMatch, new Set())) {
        matched.add(index);
      }
    });
  }
  return current.filter((_element, index) => !matched.has(index));
}

export function mergeAuditSightings(known: Finding["audit"], current: Finding["audit"]): Finding["audit"] {
  if (!known?.elements || !current) {
    return current ?? known;
  }
  const elements = [...known.elements, ...unknownElements(known.elements, current.elements ?? [])];
  return { ...current, elements, summary: current.summary.replace(/^\d+/, String(elements.length)) };
}

function hasNewViolations(previous: Finding["audit"], current: Finding["audit"]): boolean {
  if (!previous || !current?.elements) {
    return false;
  }
  if (!previous.elements) {
    return current.elements.length > Number.parseInt(previous.summary, 10);
  }
  return unknownElements(previous.elements, current.elements).length > 0;
}

function auditAfterSighting(previous: Finding["audit"], sighting: Sighting): Finding["audit"] {
  const { audit, isPartialRender } = sighting;
  if (!isPartialRender || !audit) {
    return audit;
  }
  if (!hasNewViolations(previous, audit)) {
    return previous;
  }
  const known = previous?.elements ?? [];
  return { ...audit, elements: [...known, ...unknownElements(known, audit.elements ?? [])] };
}

function reopenWithNewViolations(finding: Finding, seenAt: Date): Finding {
  const isSuppressed = finding.status === "DISMISSED" || finding.humanVerdict === "intended_behavior";
  const reopened: Finding = { ...finding, status: "NEW", verdict: "REGRESSION", updatedAt: seenAt };
  return isSuppressed ? { ...reopened, humanVerdict: undefined } : reopened;
}

export function recurFinding(existing: Finding, sighting: Sighting): Finding {
  const { runId, seenAt, evidence, audit, severity } = sighting;
  const seen = addOccurrence(existing, runId);
  const isAccessibility = existing.type === "ACCESSIBILITY";
  const isGrown = isAccessibility && hasNewViolations(existing.audit, audit);
  if (existing.status === "DISMISSED" && !isGrown) {
    return seen;
  }
  const nextAudit = isAccessibility ? auditAfterSighting(existing.audit, sighting) : undefined;
  const audited = nextAudit ? { ...seen, audit: nextAudit } : seen;
  const refreshed = isAccessibility && severity ? { ...audited, severity } : audited;
  if (existing.status === "RESOLVED") {
    return { ...refreshed, status: "NEW", verdict: "REGRESSION", evidence, updatedAt: seenAt };
  }
  const isRegressionFromThisRun = existing.status === "NEW" && existing.verdict === "REGRESSION" && findingRunIds(existing).includes(runId);
  if (isRegressionFromThisRun) {
    return existing;
  }
  if (isGrown) {
    return reopenWithNewViolations({ ...refreshed, status: existing.status }, seenAt);
  }
  return { ...refreshed, status: "RECURRING", verdict: existing.verdict ?? "KNOWN", updatedAt: seenAt };
}
