import { createHash } from "node:crypto";
import type { Baseline } from "@silly-rabbit/shared";
import { addMissingText, isApprovedState, learnBaselineState, selectComparisonState, type LearnBaselineStateInput } from "./baselineStates.js";
import type { FingerprintResult } from "./fingerprint.js";
import type { FindingDraft } from "./types.js";

export interface BaselineComparisonInput {
  screenId: string;
  current: FingerprintResult;
  baseline: Baseline;
  pageId?: string;
}

export interface BaselineComparison {
  draft?: FindingDraft;
  upgradedBaseline?: Baseline;
}

export interface EvaluateBaselineInput extends LearnBaselineStateInput {
  isLearnable: boolean;
  pageBaseline?: Baseline;
}

export interface BaselineEvaluation {
  draft?: FindingDraft;
  updatedBaseline?: Baseline;
}

function buildDivergenceDraft({ screenId, current, baseline, pageId = baseline.pageId }: BaselineComparisonInput): FindingDraft {
  const { ariaSnapshotMasked, fingerprint, textSnapshot, entityKey } = current;
  const entity = entityKey === undefined ? {} : { entityKey };
  const approved = selectComparisonState(baseline, current);
  const isTextChanged = approved.textSnapshot !== undefined && approved.textSnapshot !== textSnapshot;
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
  const textSignature = isTextChanged ? `:${createHash("sha256").update(textSnapshot).digest("hex")}` : "";

  return {
    screenId,
    type: "STATE_DIVERGENCE",
    evidence,
    maskedSignature: `${fingerprint}${textSignature}`,
    beforeScreenshotPath: approved.baselineScreenshotPath,
  };
}

export function compareWithBaseline(input: BaselineComparisonInput): BaselineComparison {
  const { current, baseline } = input;
  if (isApprovedState(baseline, current)) {
    return {};
  }
  const upgradedBaseline = addMissingText(baseline, current);
  return upgradedBaseline ? { upgradedBaseline } : { draft: buildDivergenceDraft(input) };
}

export function evaluateBaseline(input: EvaluateBaselineInput): BaselineEvaluation {
  const { existing, pageBaseline, screenId, pageId, current, runId, isLearnable } = input;
  if (existing && existing.runId !== runId) {
    const { draft, upgradedBaseline } = compareWithBaseline({ screenId, pageId, current, baseline: existing });
    return { draft, updatedBaseline: isLearnable ? upgradedBaseline : undefined };
  }
  if (!existing && pageBaseline && screenId !== pageId) {
    return { draft: buildDivergenceDraft({ screenId, pageId, current, baseline: pageBaseline }) };
  }
  return { updatedBaseline: isLearnable ? learnBaselineState(input) : undefined };
}
