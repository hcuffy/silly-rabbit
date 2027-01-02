import { join } from "node:path";
import { z } from "zod";

const RunIdSchema = z.string().uuid();
const TRACE_FILE_EXTENSION = ".zip";

export class InvalidRunTraceIdError extends Error {}

export interface TraceSettings {
  traceDirectory: string;
  recordTrace: boolean;
}

export function resolveTraceSettings(environment: Record<string, string | undefined>): TraceSettings {
  return { traceDirectory: environment.RUN_TRACE_DIR ?? "./run-traces", recordTrace: environment.RECORD_TRACE === "true" };
}

export function runTracePath(traceDirectory: string, runId: string): string {
  const parsed = RunIdSchema.safeParse(runId);
  if (!parsed.success) {
    throw new InvalidRunTraceIdError("run id must be a UUID");
  }
  return join(traceDirectory, `${parsed.data.toLowerCase()}${TRACE_FILE_EXTENSION}`);
}
