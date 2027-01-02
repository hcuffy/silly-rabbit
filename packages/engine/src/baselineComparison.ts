import type { Baseline } from "@silly-rabbit/shared";
import { addMissingText, isApprovedState, learnBaselineState, selectComparisonState, type LearnBaselineStateInput } from "./baselineStates.js";
import { describeChangedRegions } from "./changedRegions.js";
import type { FingerprintResult } from "./fingerprint.js";
import { ignoreText, ignoreTextInBaseline } from "./ignoredText.js";
import type { FindingDraft } from "./types.js";

export interface BaselineComparisonInput {
  screenId: string;
  current: FingerprintResult;
  baseline: Baseline;
  pageId?: string;
  ignoredTextPatterns?: readonly RegExp[];
}

export interface BaselineComparison {
  draft?: FindingDraft;
  upgradedBaseline?: Baseline;
}

export interface EvaluateBaselineInput extends LearnBaselineStateInput {
  isLearnable: boolean;
  pageBaseline?: Baseline;
  ignoredTextPatterns?: readonly RegExp[];
}

export interface BaselineEvaluation {
  draft?: FindingDraft;
  updatedBaseline?: Baseline;
}

function buildDivergenceDraft(input: BaselineComparisonInput): FindingDraft {
  const { screenId, current, baseline, pageId = baseline.pageId, ignoredTextPatterns = [] } = input;
  const { ariaSnapshotMasked, fingerprint, textSnapshot, entityKey } = current;
  const entity = entityKey === undefined ? {} : { entityKey };
  const approved = selectComparisonState(baseline, current);
  const comparedBefore = ignoreText(approved.textSnapshot, ignoredTextPatterns);
  const comparedAfter = ignoreText(textSnapshot, ignoredTextPatterns);
  const isTextChanged = comparedBefore !== undefined && comparedBefore !== comparedAfter;
  const comparison = isTextChanged
    ? {
        ariaSnapshot: textSnapshot,
        ariaSnapshotBefore: approved.textSnapshot,
        structureSnapshot: ariaSnapshotMasked,
        structureSnapshotBefore: approved.ariaSnapshotMasked,
        fingerprint,
        ...entity,
      }
    : { ariaSnapshot: ariaSnapshotMasked, ariaSnapshotBefore: approved.ariaSnapshotMasked, fingerprint, ...entity };
  const evidence = { ...comparison, ...(pageId === undefined ? {} : { pageId }) };
  const textSignature = isTextChanged ? `:${describeChangedRegions(comparedBefore, comparedAfter)}` : "";

  return {
    screenId,
    type: "STATE_DIVERGENCE",
    evidence,
    maskedSignature: `${fingerprint}${textSignature}`,
    beforeScreenshotPath: approved.baselineScreenshotPath,
  };
}

export function compareWithBaseline(input: BaselineComparisonInput): BaselineComparison {
  const { current, baseline, ignoredTextPatterns = [] } = input;
  const comparedCurrent = { ...current, textSnapshot: ignoreText(current.textSnapshot, ignoredTextPatterns) };
  if (isApprovedState(ignoreTextInBaseline(baseline, ignoredTextPatterns), comparedCurrent)) {
    return {};
  }
  const upgradedBaseline = addMissingText(baseline, current);
  return upgradedBaseline ? { upgradedBaseline } : { draft: buildDivergenceDraft(input) };
}

export function evaluateBaseline(input: EvaluateBaselineInput): BaselineEvaluation {
  const { existing, pageBaseline, screenId, pageId, current, runId, isLearnable, ignoredTextPatterns } = input;
  if (existing && existing.runId !== runId) {
    const { draft, upgradedBaseline } = compareWithBaseline({ screenId, pageId, current, baseline: existing, ignoredTextPatterns });
    return { draft, updatedBaseline: isLearnable ? upgradedBaseline : undefined };
  }
  if (!existing && pageBaseline && screenId !== pageId) {
    return { draft: buildDivergenceDraft({ screenId, pageId, current, baseline: pageBaseline, ignoredTextPatterns }) };
  }
  return { updatedBaseline: isLearnable ? learnBaselineState(input) : undefined };
}
