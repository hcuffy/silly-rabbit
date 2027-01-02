import type { z } from "zod";
import { isPlainObject } from "./isPlainObject.js";
import { failure, type FormatError, type ParseResult } from "./errors.js";
import { mapZodIssues, toFormatErrors, type PathIssue } from "./issueMapping.js";
import { documentToData, openSourceDocument, type SourceDocument } from "./sourceDocument.js";
import { validateStepSections, type StepSection } from "./stepValidation.js";
import { applyEnvironmentTemplating, type EnvironmentVariables } from "./templating.js";

export interface ParseFileInput {
  file: string;
  source: string;
  env: EnvironmentVariables;
}

export interface PipelineOptions<Value> {
  shapeSchema: z.ZodType;
  fullSchema: z.ZodType<Value>;
  stepSections: StepSection[];
  extraChecks?: (source: SourceDocument) => FormatError[];
  allowParameters?: boolean;
}

export interface PipelineSuccess<Value> {
  value: Value;
  variableNames: string[];
}

function collectIssues(data: unknown, options: PipelineOptions<unknown>): PathIssue[] {
  const shape = options.shapeSchema.safeParse(data);
  const shapeIssues = shape.success ? [] : mapZodIssues(shape.error.issues);
  const stepIssues = isPlainObject(data) ? validateStepSections(data, options.stepSections) : [];
  return [...shapeIssues, ...stepIssues];
}

export function runPipeline<Value>(input: ParseFileInput, options: PipelineOptions<Value>): ParseResult<PipelineSuccess<Value>> {
  const opened = openSourceDocument(input.file, input.source);
  if (opened.errors.length > 0) {
    return failure(opened.errors);
  }
  const { source } = opened;

  const templating = applyEnvironmentTemplating(source, input.env, options.allowParameters);
  if (templating.errors.length > 0) {
    return failure(templating.errors);
  }

  const loaded = documentToData(source);
  if (!loaded.ok) {
    return failure([loaded.error]);
  }
  const { data } = loaded;
  const issues = collectIssues(data, options);
  if (issues.length > 0) {
    return failure(toFormatErrors(source, issues));
  }

  const full = options.fullSchema.safeParse(data);
  if (!full.success) {
    return failure(toFormatErrors(source, mapZodIssues(full.error.issues)));
  }
  return { ok: true, value: { value: full.data, variableNames: templating.variableNames } };
}
