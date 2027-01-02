import type { Finding } from "@silly-rabbit/shared";
import { runEngineLoop as runUnguardedEngineLoop } from "../runner.js";
import { deriveScreenId } from "../screenId.js";
import type { EngineLoopInput, EngineLoopOutput } from "../types.js";

function keepUncheckedFinding(finding: Finding, prior: Finding): Finding[] {
  if (finding.status === "RESOLVED") {
    return [];
  }
  return finding.status === "RECURRING" ? [{ ...finding, audit: prior.audit }] : [finding];
}

export async function runEngineLoop(input: EngineLoopInput): Promise<EngineLoopOutput> {
  const output = await runUnguardedEngineLoop(input);
  const uncheckedScreenIds = new Set(
    input.observations.filter((observation) => observation.isAccessibilityScanIncomplete).map((observation) => deriveScreenId(observation).screenId),
  );
  const priorById = new Map(input.existingFindings.map((finding) => [finding.id, finding]));
  const findings = output.findings.flatMap((finding) => {
    const prior = priorById.get(finding.id);
    const isUnchecked = prior?.type === "ACCESSIBILITY" && uncheckedScreenIds.has(prior.screenId);
    return prior && isUnchecked ? keepUncheckedFinding(finding, prior) : [finding];
  });
  return { ...output, findings };
}
