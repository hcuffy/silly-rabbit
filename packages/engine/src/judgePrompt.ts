import { buildAriaDiff } from "./ariaDiff.js";
import { boundDiffPayload } from "./diffCeiling.js";
import type { JudgeInput } from "./judge.js";
import { delimitUntrustedContent, UNTRUSTED_CONTENT_NOTICE } from "./untrustedContent.js";

export const DEFAULT_MAX_JUDGE_PAYLOAD_CHARACTERS = 24_000;

export function buildJudgePrompt(input: JudgeInput, maxPayloadCharacters: number): string {
  const diff = buildAriaDiff(input.baselineAriaSnapshotMasked, input.currentAriaSnapshotMasked);
  const boundedDiff = boundDiffPayload(diff.text, maxPayloadCharacters);
  return [
    `Charter (what this run is testing): ${input.charter}`,
    `Screen: ${input.screenId}`,
    UNTRUSTED_CONTENT_NOTICE,
    `Accessibility-tree changes from baseline to current (masked). Unified diff: "-" lines were removed, "+" lines were added, ` +
      `unmarked lines are unchanged ancestor/neighbor context, and "@@ ... @@" lines mark omitted unchanged regions. ` +
      `${diff.removedLines} line(s) removed, ${diff.addedLines} line(s) added.`,
    diff.identical ? "(no line-level differences)" : delimitUntrustedContent(boundedDiff.text),
    "Decide whether the change from baseline to current is an intended change or a regression, and submit your verdict via the tool.",
  ].join("\n\n");
}
