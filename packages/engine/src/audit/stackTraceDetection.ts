import type { AuditSignal } from "./auditSignal.js";
import { redactUrl } from "./urlRedaction.js";

const STACK_TRACE_PATTERNS: ReadonlyArray<{ kind: string; pattern: RegExp }> = [
  { kind: "python", pattern: /Traceback \(most recent call last\)/ },
  { kind: "java", pattern: /\n\s*at\s+[\w$.]+\([\w$]+\.java:\d+\)/ },
  { kind: "dotnet", pattern: /\bat\s+[\w.<>]+\([^)]*\)\s+in\s+[^\n]+:line\s+\d+/ },
  { kind: "php", pattern: /Fatal error:.*on line \d+|Stack trace:\s*#0\s/ },
  { kind: "ruby", pattern: /\.rb:\d+:in\s+[\x60']/ },
  { kind: "node", pattern: /\n\s*at\s+(?:[\w$.<>\s]+\s+\()?[^\n()]*:\d+:\d+\)?/ },
];

export const MAX_INSPECTED_BODY_CHARACTERS = 20_000;

export function detectStackTraceKind(body: string): string | undefined {
  const inspected = body.slice(0, MAX_INSPECTED_BODY_CHARACTERS);
  return STACK_TRACE_PATTERNS.find(({ pattern }) => pattern.test(inspected))?.kind;
}

export interface ServerErrorResponse {
  url: string;
  status: number;
  contentType: string;
  body: string;
}

const INSPECTABLE_CONTENT_TYPE = /html|json|text/i;

export function evaluateServerErrorBody(response: ServerErrorResponse): AuditSignal | undefined {
  if (response.status < 500 || !INSPECTABLE_CONTENT_TYPE.test(response.contentType)) {
    return undefined;
  }
  const kind = detectStackTraceKind(response.body);
  if (!kind) {
    return undefined;
  }
  const location = redactUrl(response.url);
  return {
    category: "SECURITY",
    rule: "stack-trace-exposed",
    severity: "MEDIUM",
    signature: `stack-trace-exposed:${location}:${kind}`,
    summary: `HTTP ${response.status} response from ${location} exposes a ${kind} stack trace (response body not stored)`,
  };
}
