import { createHash } from "node:crypto";
import type { Baseline } from "@silly-rabbit/shared";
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

export function compareWithBaseline({ screenId, current, baseline }: BaselineComparisonInput): BaselineComparison {
  const { ariaSnapshotMasked, fingerprint, textSnapshot } = current;
  const isTextChanged = baseline.textSnapshot !== undefined && baseline.textSnapshot !== textSnapshot;
  const isStructureChanged = baseline.fingerprint !== fingerprint;

  if (!isTextChanged && !isStructureChanged) {
    return baseline.textSnapshot === undefined ? { upgradedBaseline: { ...baseline, textSnapshot } } : {};
  }

  const evidence = isTextChanged
    ? {
        ariaSnapshot: textSnapshot,
        ariaSnapshotBefore: baseline.textSnapshot,
        structureSnapshot: ariaSnapshotMasked,
        structureSnapshotBefore: baseline.ariaSnapshotMasked,
        fingerprint,
      }
    : { ariaSnapshot: ariaSnapshotMasked, ariaSnapshotBefore: baseline.ariaSnapshotMasked, fingerprint };
  const textSignature = isTextChanged ? `:${createHash("sha256").update(textSnapshot).digest("hex")}` : "";

  return {
    draft: {
      screenId,
      type: "STATE_DIVERGENCE",
      evidence,
      maskedSignature: `${fingerprint}${textSignature}`,
      beforeScreenshotPath: baseline.baselineScreenshotPath,
    },
  };
}
