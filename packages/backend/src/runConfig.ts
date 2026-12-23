import { describeAllowedActionsMisuse, type AllowedActions, type RunMode } from "@silly-rabbit/shared";

export class RunConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RunConfigError";
  }
}

export function assertRunConfig(mode: RunMode, allowedActions: AllowedActions | undefined): void {
  const problem = describeAllowedActionsMisuse(mode, allowedActions);
  if (problem) {
    throw new RunConfigError(problem);
  }
}
