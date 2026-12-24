import type { Finding } from "@silly-rabbit/shared";
import dayjs from "dayjs";
import { reproDownloadUrl, type RunDetail, type TargetStats } from "../lib/apiClient.js";

import { formatAuditRule, FINDING_TYPE_LABELS } from "../lib/findingLabels.js";
import { AgentSummaryPanel } from "./AgentSummaryPanel.js";
import { AllowedActionsPanel } from "./AllowedActionsPanel.js";
import { JudgeEvidencePanel } from "./JudgeEvidencePanel.js";
import { LlmUsagePanel } from "./LlmUsagePanel.js";
import { TestRunSection } from "./TestRunSection.js";

const DATE_TIME_FORMAT = "YYYY-MM-DD HH:mm:ss";

interface RunDetailsTabProps {
  run: RunDetail;
  targetStats: TargetStats | undefined;
}

function describeRepro(finding: Finding): string {
  return finding.audit ? formatAuditRule(finding.audit.rule) : FINDING_TYPE_LABELS[finding.type];
}

export function RunDetailsTab({ run, targetStats }: RunDetailsTabProps) {
  const reproFindings = run.findings.filter((finding) => finding.reproSpecPath);
  const scoredTargetStats = targetStats && targetStats.agree + targetStats.disagree > 0 ? targetStats : undefined;

  return (
    <div className="run-details">
      <section aria-label="Run metadata">
        <h3>Run</h3>
        <dl className="run-details__facts">
          <dt>Target</dt>
          <dd>{run.targetBaseUrl}</dd>
          <dt>Charter</dt>
          <dd>{run.charter}</dd>
          <dt>Triggered by</dt>
          <dd>{run.triggeredBy ?? "unknown"}</dd>
          <dt>Started</dt>
          <dd>{dayjs(run.startedAt).format(DATE_TIME_FORMAT)}</dd>
          {run.finishedAt && (
            <>
              <dt>Finished</dt>
              <dd>{dayjs(run.finishedAt).format(DATE_TIME_FORMAT)}</dd>
            </>
          )}
        </dl>
        {targetStats && (
          <p className="finding-stats">
            Across all runs against this target: {targetStats.newCount} new · {targetStats.suppressedCount} suppressed all-time
          </p>
        )}
        {scoredTargetStats && (
          <p className="finding-stats">
            Judge accuracy all-time (D8 findings with feedback only): {scoredTargetStats.agree} agree · {scoredTargetStats.disagree} disagree
          </p>
        )}
      </section>
      {run.allowedActions && <AllowedActionsPanel allowedActions={run.allowedActions} />}
      {run.agent && <AgentSummaryPanel summary={run.agent} />}
      {run.judgeEvidence && <JudgeEvidencePanel evidence={run.judgeEvidence} />}
      {run.llmUsage && <LlmUsagePanel usage={run.llmUsage} />}
      {run.testRun && <TestRunSection testRun={run.testRun} />}
      {reproFindings.length > 0 && (
        <section aria-label="Repro specs">
          <h3>Repro specs</h3>
          <ul className="run-details__repros">
            {reproFindings.map((finding) => (
              <li key={finding.id}>
                {describeRepro(finding)} ·{" "}
                <a href={reproDownloadUrl(finding.id)} download>
                  Download repro
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
