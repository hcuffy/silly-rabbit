import { describeUnverifiedGoal } from "@silly-rabbit/shared";
import dayjs from "dayjs";
import type { RunDetail } from "../lib/apiClient.js";
import { formatCostUsd } from "../lib/formatCost.js";
import { hostnameOf } from "../lib/hostnameOf.js";
import { isTerminalStatus } from "../lib/queries.js";
import { RunArtifactLinks } from "./RunArtifactLinks.js";
import { RunBadges } from "./RunBadges.js";
import { RunId } from "./RunId.js";
import { RunLifecycleControls } from "./RunLifecycleControls.js";
import { RunReportExport } from "./RunReportExport.js";
import { StatusBadge } from "./StatusBadge.js";

interface RunHeaderProps {
  run: RunDetail;
  runLabel: string;
  openFindingCount: number;
  onDeleted: () => void;
}

function MeterTile({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="run-meters__tile">
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

export function RunHeader({ run, runLabel, openFindingCount, onDeleted }: RunHeaderProps) {
  return (
    <header className="run-header">
      <div className="run-header__title-row">
        <h2 className="run-header__title">{hostnameOf(run.targetBaseUrl)}</h2>
        <StatusBadge status={run.status} unverifiedGoalReason={describeUnverifiedGoal(run)} />
      </div>
      <p className="run-header__subtitle">
        {runLabel} · <RunId id={run.id} /> · Started {dayjs(run.startedAt).format("YYYY-MM-DD HH:mm")}
      </p>
      <RunBadges mode={run.mode} authOutcome={run.authOutcome} />
      <dl className="run-meters" aria-label="Run meters">
        <MeterTile label="Steps" value={run.stepsUsed} />
        <MeterTile label="LLM calls" value={run.llmCallsUsed} />
        <MeterTile label="Cost" value={formatCostUsd(run.costUsd)} />
        <MeterTile label="Open findings" value={openFindingCount} />
      </dl>
      <RunArtifactLinks runId={run.id} findings={run.findings} isFinished={isTerminalStatus(run.status)} />
      <div className="run-header__actions">
        <RunLifecycleControls run={run} onDeleted={onDeleted} />
        {isTerminalStatus(run.status) && <RunReportExport runId={run.id} />}
      </div>
    </header>
  );
}
