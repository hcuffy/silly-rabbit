import type { Baseline, BaselineState } from "@silly-rabbit/shared";
import type { FingerprintResult } from "./fingerprint.js";

export interface LearnBaselineStateInput {
  existing: Baseline | undefined;
  screenId: string;
  current: FingerprintResult;
  runId: string;
  now: Date;
}

export interface AcceptIntoBaselineInput {
  existing: Baseline | undefined;
  accepted: Baseline;
  replacedAriaSnapshot?: string;
}

export interface ComparisonState {
  ariaSnapshotMasked: string;
  baselineScreenshotPath?: string;
}

function listStates(baseline: Baseline): BaselineState[] {
  const { fingerprint, ariaSnapshotMasked, alternateStates = [] } = baseline;
  return [{ fingerprint, ariaSnapshotMasked }, ...alternateStates];
}

function countSharedLines(first: string, second: string): number {
  const remaining = first.split("\n");
  return second.split("\n").filter((line) => {
    const index = remaining.indexOf(line);
    if (index === -1) {
      return false;
    }
    remaining.splice(index, 1);
    return true;
  }).length;
}

function similarity(first: string, second: string): number {
  return countSharedLines(first, second) / Math.max(first.split("\n").length, second.split("\n").length);
}

export function isApprovedState(baseline: Baseline, fingerprint: string): boolean {
  return listStates(baseline).some((state) => state.fingerprint === fingerprint);
}

export function learnBaselineState({ existing, screenId, current, runId, now }: LearnBaselineStateInput): Baseline | undefined {
  if (!existing) {
    return { screenId, ...current, capturedAt: now, runId };
  }
  if (existing.runId !== runId || isApprovedState(existing, current.fingerprint)) {
    return undefined;
  }
  return { ...existing, alternateStates: [...(existing.alternateStates ?? []), current] };
}

export function selectComparisonState(baseline: Baseline, currentAriaSnapshotMasked: string): ComparisonState {
  const score = (state: BaselineState) => similarity(state.ariaSnapshotMasked, currentAriaSnapshotMasked);
  const [primary, ...alternates] = listStates(baseline);
  const closest = alternates.reduce((best, state) => (score(state) > score(best) ? state : best), primary!);
  return closest === primary
    ? { ariaSnapshotMasked: closest.ariaSnapshotMasked, baselineScreenshotPath: baseline.baselineScreenshotPath }
    : { ariaSnapshotMasked: closest.ariaSnapshotMasked };
}

export function acceptIntoBaseline({ existing, accepted, replacedAriaSnapshot }: AcceptIntoBaselineInput): Baseline {
  if (!existing) {
    return accepted;
  }
  if (isApprovedState(existing, accepted.fingerprint)) {
    return existing;
  }
  const { fingerprint, ariaSnapshotMasked } = accepted;
  const alternateStates = existing.alternateStates ?? [];
  const replacedIndex = alternateStates.findIndex((state) => state.ariaSnapshotMasked === replacedAriaSnapshot);
  if (replacedIndex !== -1) {
    return { ...existing, alternateStates: alternateStates.with(replacedIndex, { fingerprint, ariaSnapshotMasked }) };
  }
  if (existing.ariaSnapshotMasked === replacedAriaSnapshot) {
    return { ...accepted, alternateStates: existing.alternateStates };
  }
  return { ...existing, alternateStates: [...alternateStates, { fingerprint, ariaSnapshotMasked }] };
}
