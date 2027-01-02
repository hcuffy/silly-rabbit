import { redactSensitiveQueryValues } from "@silly-rabbit/engine";
import type { Run } from "@silly-rabbit/shared";
import { loginLines, STORED_LOGIN_DECLARATION } from "../reproSpecSetup.js";
import { renderSpec } from "./code.js";
import { sessionBody } from "./sessionSpec.js";

export type ExportableRun = Pick<Run, "id" | "targetBaseUrl" | "status" | "mode" | "agent" | "recordedSteps" | "recordedLogin"> & {
  hasFailedChecks: boolean;
};

export function exportRunToPlaywrightSpec(run: ExportableRun): string {
  const { id, status, mode, agent, recordedSteps, recordedLogin, hasFailedChecks } = run;
  if (!recordedSteps?.length) {
    throw new Error(`run ${id} has no recorded actions; only agent and explorer runs can be exported`);
  }
  if (status !== "COMPLETED" || hasFailedChecks || (mode === "agent" && !agent?.endStateVerified)) {
    throw new Error(`cannot export run ${id} because it did not pass`);
  }
  const targetBaseUrl = redactSensitiveQueryValues(run.targetBaseUrl);
  const { baseOrigin, fixtures, body } = sessionBody({ targetBaseUrl, steps: recordedSteps }, { assertOutcomes: true });
  const login = recordedLogin?.login ? loginLines(recordedLogin.login) : [];
  const declarations = recordedLogin?.usesStoredLogin ? [STORED_LOGIN_DECLARATION] : [];
  const title = `recorded run on ${new URL(targetBaseUrl).host}`;
  return renderSpec({ title, baseOrigin, fixtures, body: [...login, ...body], declarations });
}
