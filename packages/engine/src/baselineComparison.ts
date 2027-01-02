import { createHash } from "node:crypto";
import type { Baseline } from "@silly-rabbit/shared";
import { addMissingText, isApprovedState, learnBaselineState, selectComparisonState, type LearnBaselineStateInput } from "./baselineStates.js";
import type { FingerprintResult } from "./fingerprint.js";
import type { FindingDraft } from "./types.js";

export interface BaselineComparisonInput {
  screenId: string;
  current: FingerprintResult;
  baseline: Baseline;
}

export interface BaselineComparison {
  draft?: FindingDraft;
  upgradedBaseline?: Baseline;
}

export interface EvaluateBaselineInput extends LearnBaselineStateInput {
  isFullyRendered: boolean;
}

export interface BaselineEvaluation {
  draft?: FindingDraft;
  updatedBaseline?: Baseline;
}

export function compareWithBaseline({ screenId, current, baseline }: BaselineComparisonInput): BaselineComparison {
  if (isApprovedState(baseline, current)) {
    return {};
  }
  const upgradedBaseline = addMissingText(baseline, current);
  if (upgradedBaseline) {
    return { upgradedBaseline };
  }

  const { ariaSnapshotMasked, fingerprint, textSnapshot, entityKey } = current;
  const entity = entityKey === undefined ? {} : { entityKey };
  const approved = selectComparisonState(baseline, current);
  const isTextChanged = approved.textSnapshot !== undefined && approved.textSnapshot !== textSnapshot;
  const evidence = isTextChanged
    ? {
        ariaSnapshot: textSnapshot,
        ariaSnapshotBefore: approved.textSnapshot,
        structureSnapshot: ariaSnapshotMasked,
        structureSnapshotBefore: approved.ariaSnapshotMasked,
        fingerprint,
        ...entity,
      }
    : { ariaSnapshot: ariaSnapshotMasked, ariaSnapshotBefore: approved.ariaSnapshotMasked, fingerprint, ...entity };
  const textSignature = isTextChanged ? `:${createHash("sha256").update(textSnapshot).digest("hex")}` : "";

  return {
    draft: {
      screenId,
      type: "STATE_DIVERGENCE",
      evidence,
      maskedSignature: `${fingerprint}${textSignature}`,
      beforeScreenshotPath: approved.baselineScreenshotPath,
    },
  };
}

export function evaluateBaseline(input: EvaluateBaselineInput): BaselineEvaluation {
  const { existing, screenId, current, runId, isFullyRendered } = input;
  if (existing && existing.runId !== runId) {
    const { draft, upgradedBaseline } = compareWithBaseline({ screenId, current, baseline: existing });
    return { draft, updatedBaseline: isFullyRendered ? upgradedBaseline : undefined };
  }
  return { updatedBaseline: isFullyRendered ? learnBaselineState(input) : undefined };
}
