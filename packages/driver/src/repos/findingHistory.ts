import type { Finding } from "@silly-rabbit/shared";

function isTriagedByHuman(finding: Finding): boolean {
  return finding.status === "DISMISSED" || (finding.status === "RESOLVED" && finding.humanVerdict !== undefined);
}

function reconstructUnrecordedSighting(current: Finding, runId: string): Finding {
  if (current.runId !== runId || current.status !== "RECURRING") {
    return current;
  }
  const { verdict, ...rest } = current;
  return { ...rest, ...(verdict === "KNOWN" ? {} : { verdict }), status: "NEW" };
}

function resolveStatus(current: Finding, recorded: Finding): Finding["status"] {
  if (isTriagedByHuman(current)) {
    return current.status;
  }
  return recorded.status === "DISMISSED" ? current.status : recorded.status;
}

export function viewFindingAtRun(current: Finding, runId: string, recorded: Finding | undefined): Finding {
  const sighting = recorded ?? reconstructUnrecordedSighting(current, runId);
  const history = { ...sighting };
  delete history.humanVerdict;
  return {
    ...history,
    id: current.id,
    runId: current.runId,
    ...(current.runIds ? { runIds: current.runIds } : {}),
    status: resolveStatus(current, sighting),
    ...(current.humanVerdict ? { humanVerdict: current.humanVerdict } : {}),
  };
}
