import type { z } from "zod";
import type { FormatError } from "./errors.js";
import { looksLikeApiKey } from "./secretScan.js";
import { locatePath, type PathSegment, type SourceDocument } from "./sourceDocument.js";

export interface PathIssue {
  path: PathSegment[];
  message: string;
  keyName?: string;
}

const SECRET_KEY_NAME = /key|token|secret|password/i;

function toPathSegments(path: readonly PropertyKey[]): PathSegment[] {
  return path.filter((segment): segment is PathSegment => typeof segment !== "symbol");
}

function describeIssue(issue: z.core.$ZodIssue, path: PathSegment[]): string {
  if (/received undefined/.test(issue.message)) {
    return `missing required field "${String(path.at(-1) ?? "value")}"`;
  }
  return issue.message;
}

function describeUnknownKey(key: string): string {
  if (looksLikeApiKey(key)) {
    return "unknown key (its name looks like an API key, so it is not shown). API keys never go in config";
  }
  return SECRET_KEY_NAME.test(key)
    ? `unknown key "${key}". API keys never go in config: use apiKeyEnv with the NAME of an environment variable`
    : `unknown key "${key}"`;
}

export function mapZodIssues(issues: readonly z.core.$ZodIssue[], basePath: readonly PathSegment[] = []): PathIssue[] {
  return issues.flatMap((issue): PathIssue[] => {
    const path = [...basePath, ...toPathSegments(issue.path)];
    if (issue.code === "unrecognized_keys") {
      return issue.keys.map((key) => ({ path, message: describeUnknownKey(key), keyName: key }));
    }
    return [{ path, message: describeIssue(issue, path) }];
  });
}

export function toFormatErrors(source: SourceDocument, issues: readonly PathIssue[]): FormatError[] {
  return issues
    .map((issue) => {
      const { line, column } = locatePath(source, issue.path, issue.keyName);
      return { file: source.file, line, column, message: issue.message };
    })
    .sort((left, right) => left.line - right.line || left.column - right.column);
}
