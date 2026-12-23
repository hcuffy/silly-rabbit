import { failure, type ParseResult } from "./errors.js";
import { mapZodIssues, toFormatErrors } from "./issueMapping.js";
import { RunFileSchema, type RabbitRun } from "./runFileSchema.js";
import { findApiKeyLikeValues } from "./secretScan.js";
import { documentToData, openSourceDocument } from "./sourceDocument.js";

export interface ParseRunFileInput {
  file: string;
  source: string;
}

export function parseRabbitRun(input: ParseRunFileInput): ParseResult<RabbitRun> {
  const opened = openSourceDocument(input.file, input.source);
  if (opened.errors.length > 0) {
    return failure(opened.errors);
  }

  const secretErrors = findApiKeyLikeValues(opened.source);
  if (secretErrors.length > 0) {
    return failure(secretErrors);
  }

  const loaded = documentToData(opened.source);
  if (!loaded.ok) {
    return failure([loaded.error]);
  }

  const parsed = RunFileSchema.safeParse(loaded.data);
  if (!parsed.success) {
    return failure(toFormatErrors(opened.source, mapZodIssues(parsed.error.issues)));
  }
  return { ok: true, value: parsed.data };
}
