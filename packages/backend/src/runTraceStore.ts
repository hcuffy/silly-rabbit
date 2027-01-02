import { join } from "node:path";
import { z } from "zod";

const RunIdSchema = z.string().uuid();
const TRACE_FILE_EXTENSION = ".zip";

export function runTracePath(traceDirectory: string, runId: string): string {
  return join(traceDirectory, `${RunIdSchema.parse(runId).toLowerCase()}${TRACE_FILE_EXTENSION}`);
}
