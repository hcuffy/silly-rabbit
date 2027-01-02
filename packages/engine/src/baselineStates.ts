import type { Baseline, BaselineState, Finding } from "@silly-rabbit/shared";
import type { FingerprintResult } from "./fingerprint.js";

export interface LearnBaselineStateInput {
  existing: Baseline | undefined;
  screenId: string;
  pageId?: string;
  current: FingerprintResult;
  runId: string;
  now: Date;
}

export interface AcceptIntoBaselineInput {
  existing: Baseline | undefined;
  accepted: Baseline;
  replacedEvidence: Finding["evidence"];
}

export interface ComparisonState {
  ariaSnapshotMasked: string;
  textSnapshot?: string;
  baselineScreenshotPath?: string;
}

function toState({ fingerprint, ariaSnapshotMasked, textSnapshot, entityKey }: BaselineState): BaselineState {
  return {
    fingerprint,
    ariaSnapshotMasked,
    ...(textSnapshot === undefined ? {} : { textSnapshot }),
    ...(entityKey === undefined ? {} : { entityKey }),
  };
}

function listStates(baseline: Baseline): BaselineState[] {
  return [toState(baseline), ...(baseline.alternateStates ?? [])];
}

function listComparableStates(baseline: Baseline, entityKey: string | undefined): BaselineState[] {
  const states = listStates(baseline);
  const sameEntity = states.filter((state) => state.entityKey === entityKey);
  return sameEntity.length > 0 ? sameEntity : states;
}

function replaceState(baseline: Baseline, index: number, state: BaselineState): Baseline {
  if (index === 0) {
    return { ...baseline, ...state };
  }
  return { ...baseline, alternateStates: (baseline.alternateStates ?? []).with(index - 1, state) };
}

function countShared(first: string[], second: string[]): number {
  const remaining = [...first];
  return second.filter((part) => {
    const index = remaining.indexOf(part);
    if (index === -1) {
      return false;
    }
    remaining.splice(index, 1);
    return true;
  }).length;
}

function similarity(first: string, second: string, separator: string | RegExp): number {
  const firstParts = first.split(separator);
  const secondParts = second.split(separator);
  return countShared(firstParts, secondParts) / Math.max(firstParts.length, secondParts.length);
}

export function isSameState(stored: BaselineState, candidate: BaselineState): boolean {
  const isSameText = candidate.textSnapshot === undefined || stored.textSnapshot === candidate.textSnapshot;
  return stored.fingerprint === candidate.fingerprint && isSameText;
}

export function isApprovedState(baseline: Baseline, candidate: BaselineState): boolean {
  return listComparableStates(baseline, candidate.entityKey).some((state) => isSameState(state, candidate));
}

function isLearnedForEntity(baseline: Baseline, candidate: BaselineState): boolean {
  return listStates(baseline).some((state) => state.entityKey === candidate.entityKey && isSameState(state, candidate));
}

export function addMissingText(baseline: Baseline, current: FingerprintResult): Baseline | undefined {
  const states = listStates(baseline);
  const index = states.findIndex((state) => state.fingerprint === current.fingerprint && state.textSnapshot === undefined);
  if (index === -1) {
    return undefined;
  }
  return replaceState(baseline, index, { ...states[index]!, textSnapshot: current.textSnapshot });
}

export function learnBaselineState({ existing, screenId, pageId, current, runId, now }: LearnBaselineStateInput): Baseline | undefined {
  if (!existing) {
    return { screenId, ...(pageId === undefined ? {} : { pageId }), ...toState(current), capturedAt: now, runId };
  }
  if (existing.runId !== runId || isLearnedForEntity(existing, current)) {
    return undefined;
  }
  return { ...existing, alternateStates: [...(existing.alternateStates ?? []), toState(current)] };
}

export function findPageBaseline(baselines: Iterable<Baseline>, pageId: string, runId: string): Baseline | undefined {
  const earlier = [...baselines].filter((baseline) => (baseline.pageId ?? baseline.screenId) === pageId && baseline.runId !== runId);
  const primary = earlier.find((baseline) => baseline.screenId === pageId) ?? earlier[0];
  if (!primary) {
    return undefined;
  }
  const otherStates = earlier.filter((baseline) => baseline !== primary).flatMap((baseline) => listStates(baseline));
  return { ...primary, alternateStates: [...(primary.alternateStates ?? []), ...otherStates] };
}

export function selectComparisonState(baseline: Baseline, current: FingerprintResult): ComparisonState {
  const states = listComparableStates(baseline, current.entityKey);
  const sameStructure = states.filter((state) => state.fingerprint === current.fingerprint);
  const structureScore = (state: BaselineState) => similarity(state.ariaSnapshotMasked, current.ariaSnapshotMasked, "\n");
  const textScore = (state: BaselineState) => similarity(state.textSnapshot ?? "", current.textSnapshot, /\s+/);
  const [first, ...rest] = sameStructure.length > 0 ? sameStructure : states;
  const closest = rest.reduce(
    (best, state) => ((structureScore(state) - structureScore(best) || textScore(state) - textScore(best)) > 0 ? state : best),
    first!,
  );
  const { ariaSnapshotMasked, textSnapshot } = closest;
  const isPrimary = closest.fingerprint === baseline.fingerprint && closest.textSnapshot === baseline.textSnapshot;
  return { ariaSnapshotMasked, textSnapshot, ...(isPrimary ? { baselineScreenshotPath: baseline.baselineScreenshotPath } : {}) };
}

export function acceptIntoBaseline({ existing, accepted, replacedEvidence }: AcceptIntoBaselineInput): Baseline {
  if (!existing) {
    return accepted;
  }
  if (isLearnedForEntity(existing, accepted)) {
    return existing;
  }
  const { ariaSnapshotBefore, structureSnapshotBefore } = replacedEvidence;
  const replacedStructure = structureSnapshotBefore ?? ariaSnapshotBefore;
  const replacedText = structureSnapshotBefore === undefined ? undefined : ariaSnapshotBefore;
  const states = listStates(existing);
  const index = states.findIndex(
    (state) =>
      (state.entityKey === undefined || state.entityKey === accepted.entityKey) &&
      state.ariaSnapshotMasked === replacedStructure &&
      (replacedText === undefined || state.textSnapshot === replacedText),
  );
  if (index === -1) {
    return { ...existing, alternateStates: [...(existing.alternateStates ?? []), toState(accepted)] };
  }
  if (index === 0) {
    const { pageId, alternateStates } = existing;
    return { ...accepted, ...(pageId === undefined ? {} : { pageId }), ...(alternateStates ? { alternateStates } : {}) };
  }
  return replaceState(existing, index, toState(accepted));
}
