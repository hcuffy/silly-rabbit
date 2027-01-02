import type { AriaNode } from "./ariaTree.js";

export const TRANSIENT_ROLES = new Set(["alert", "status", "progressbar"]);

export function isTransientNode(node: AriaNode): boolean {
  return TRANSIENT_ROLES.has(node.role);
}

const ISO_TIMESTAMP = /\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?\b/g;
const ISO_DATE = /\b\d{4}-\d{2}-\d{2}\b/g;
const SIMPLE_DATE = /\b\d{1,2}[./]\d{1,2}[./]\d{2,4}\b/g;
const ENGLISH_TIME_UNITS = "(?:second|minute|hour|day|week|month|year)s?";
const ABBREVIATED_TIME_UNITS = "(?:sec|min|hr|wk|mo|yr)s?";
const RELATIVE_TIME_AGO = new RegExp(`\\b\\d+(?:\\s+${ENGLISH_TIME_UNITS}|\\s*${ABBREVIATED_TIME_UNITS}\\.?|[smhdw])\\s+ago\\b`, "gi");
const RELATIVE_TIME_IN = new RegExp(`\\bin\\s+\\d+(?:\\s+${ENGLISH_TIME_UNITS}|\\s*${ABBREVIATED_TIME_UNITS})\\b`, "gi");
const RELATIVE_TIME_NOW = /\bjust now\b/gi;

const GERMAN_TIME_UNITS = "Sekunden?|Minuten?|Stunden?|Tage?n?|Wochen?|Monate?n?|Jahre?n?";
const RELATIVE_TIME_AGO_DE = new RegExp(`\\bvor\\s+\\d+\\s+(?:${GERMAN_TIME_UNITS})\\b`, "gi");
const RELATIVE_TIME_IN_DE = new RegExp(`\\bin\\s+\\d+\\s+(?:${GERMAN_TIME_UNITS})\\b`, "gi");
const RELATIVE_TIME_NOW_DE = /\bgerade eben\b/gi;

const CLOCK_TIME = /(?<!\d)(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?(?!\d)/g;
const TRAILING_SPACED_CLOCK_TIME = /(?<!\d)(?:[01]\d|2[0-3])\s[0-5]\d(?=[\s.,;)\]]*(?:<TIME>|$))/g;
const INTRODUCED_SPACED_CLOCK_TIME = /(?<=\b(?:um|at|am)\s+)(?:[01]\d|2[0-3])\s[0-5]\d(?!\d)/gi;
const MARKED_SPACED_CLOCK_TIME = /(?<!\d)(?:[01]\d|2[0-3])\s[0-5]\d(?=\s*(?:uhr|[ap]\.?m(?![a-z])))/gi;
const DATED_SPACED_CLOCK_TIME = /(?<=\d{1,2}[./]\d{1,2}[./]\d{2,4},?\s+)(?:[01]\d|2[0-3])\s[0-5]\d(?!\d)/g;

export const TIME_PATTERNS = [
  ISO_TIMESTAMP,
  DATED_SPACED_CLOCK_TIME,
  ISO_DATE,
  SIMPLE_DATE,
  RELATIVE_TIME_AGO,
  RELATIVE_TIME_IN,
  RELATIVE_TIME_NOW,
  RELATIVE_TIME_AGO_DE,
  RELATIVE_TIME_IN_DE,
  RELATIVE_TIME_NOW_DE,
  CLOCK_TIME,
  MARKED_SPACED_CLOCK_TIME,
  INTRODUCED_SPACED_CLOCK_TIME,
  TRAILING_SPACED_CLOCK_TIME,
];

export const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
export const LONG_HEX = /\b[0-9a-f]{16,}\b/gi;
const LONG_TOKEN = /\b[A-Za-z0-9_-]{24,}\b/g;
export const ID_PATTERNS = [UUID, LONG_HEX, LONG_TOKEN];

const LONG_NUMBER = /\b\d{9,}\b/g;
const SHORT_HASH = /\b(?=[a-f]*\d)(?=\d*[a-f])[0-9a-f]{7,15}\b/g;
export const VOLATILE_VALUE_PATTERNS = [LONG_NUMBER, SHORT_HASH];

export const NUMBER_TOKEN = /\d{1,3}(?:[.,]\d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)?/g;

export function canonicalizeNumber(raw: string): string {
  const parts = raw.split(/[.,]/);
  if (parts.length === 1) {
    return parts[0] ?? raw;
  }

  const last = parts[parts.length - 1] ?? "";
  if (last.length <= 2) {
    const integerPart = parts.slice(0, -1).join("");
    return `${integerPart}.${last}`;
  }
  return parts.join("");
}

function matchesWhole(text: string, patterns: RegExp[]): boolean {
  return patterns.some((pattern) => {
    const anchored = new RegExp(`^(?:${pattern.source})$`, pattern.flags.replace("g", ""));
    return anchored.test(text);
  });
}

function replaceAllPatterns(text: string, patterns: RegExp[], token: string): string {
  return patterns.reduce((accumulator, pattern) => accumulator.replace(pattern, token), text);
}

export function maskText(text: string): string {
  const trimmed = text.trim();
  if (matchesWhole(trimmed, TIME_PATTERNS)) {
    return "<TIME>";
  }
  const idPatterns = [...ID_PATTERNS, ...VOLATILE_VALUE_PATTERNS];
  if (matchesWhole(trimmed, idPatterns)) {
    return "<ID>";
  }

  let working = replaceAllPatterns(trimmed, TIME_PATTERNS, "<TIME>");
  working = replaceAllPatterns(working, idPatterns, "<ID>");

  const numbers: string[] = [];
  working = working.replace(NUMBER_TOKEN, (match) => {
    numbers.push(canonicalizeNumber(match));
    return "";
  });

  const specialTokens = [...working.matchAll(/<TIME>|<ID>/g)].map((m) => m[0]);
  const hasOtherWords = working.replace(/<TIME>|<ID>/g, "").trim().length > 0;

  const parts = [...specialTokens, ...numbers];
  if (hasOtherWords) {
    parts.push("<TEXT>");
  }

  return parts.length > 0 ? parts.join(" ") : "<TEXT>";
}

export const STACK_LOCATION = /:\d+:\d+\b/g;
export const ERROR_NUMBER = /\b\d+\b/g;

export function maskErrorMessage(message: string): string {
  let masked = replaceAllPatterns(message, TIME_PATTERNS, "<TIME>");
  masked = replaceAllPatterns(masked, ID_PATTERNS, "<ID>");
  return masked.replace(STACK_LOCATION, ":<LINE>:<COL>").replace(ERROR_NUMBER, "<NUM>");
}
