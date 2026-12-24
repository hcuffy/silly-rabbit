import type { AuditSignal } from "./auditSignal.js";
import { originOf, redactUrl } from "./urlRedaction.js";

type Detector = (lines: readonly string[], body: string) => boolean;

function anyLineMatches(pattern: RegExp): Detector {
  return (lines) => lines.some((line) => pattern.test(line));
}

const STACK_TRACE_DETECTORS: ReadonlyArray<{ kind: string; detects: Detector }> = [
  { kind: "python", detects: (_lines, body) => body.includes("Traceback (most recent call last)") },
  { kind: "java", detects: anyLineMatches(/^[ \t]*at [\w$.]+\([\w$]+\.java:\d+\)/) },
  { kind: "dotnet", detects: anyLineMatches(/^[ \t]*at [\w.<>]+\([^)]*\) in .+:line \d+/) },
  {
    kind: "php",
    detects: (lines, body) =>
      lines.some((line) => line.includes("Fatal error:") && /on line \d+/.test(line)) || /Stack trace:[ \t\r\n]*#0[ \t\r\n]/.test(body),
  },
  { kind: "ruby", detects: anyLineMatches(/\.rb:\d+:in [\x60']/) },
  { kind: "node", detects: anyLineMatches(/^[ \t]*at [^\n]*:\d+:\d+\)?\r?$/) },
];

export const MAX_INSPECTED_BODY_CHARACTERS = 20_000;
export const MAX_INSPECTED_BODY_BYTES = MAX_INSPECTED_BODY_CHARACTERS * 4;
export const MAX_INSPECTED_CONTENT_LENGTH_BYTES = 1_000_000;

const INSPECTABLE_CONTENT_TYPE = /text|html|json|xml|javascript/i;

export function isInspectableErrorContentType(contentType: string): boolean {
  return INSPECTABLE_CONTENT_TYPE.test(contentType);
}

export function detectStackTraceKind(body: string): string | undefined {
  const inspected = body.slice(0, MAX_INSPECTED_BODY_CHARACTERS);
  const lines = inspected.split("\n");
  return STACK_TRACE_DETECTORS.find(({ detects }) => detects(lines, inspected))?.kind;
}

export interface ServerErrorResponse {
  url: string;
  pageUrl: string;
  status: number;
  contentType: string;
  body: string;
}

export function evaluateServerErrorBody(response: ServerErrorResponse): AuditSignal | undefined {
  if (response.status < 500 || !isInspectableErrorContentType(response.contentType)) {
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
    origin: originOf(response.pageUrl),
    severity: "MEDIUM",
    signature: `stack-trace-exposed:${location}:${kind}`,
    summary: `HTTP ${response.status} response from ${location} exposes a ${kind} stack trace (response body not stored)`,
  };
}
