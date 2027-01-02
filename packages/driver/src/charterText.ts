import { assertNotDestructive, ConcreteRoutePathSchema, DEFAULT_DESTRUCTIVE_PATTERNS, SafetyViolation } from "@silly-rabbit/shared";
import type { CharterIntent } from "./types.js";

const CLAUSE_BOUNDARY_PATTERN =
  /[.;!?](?=\s|$)|\n|\s(?:but|then|instead)\s|(?:,|\sand\s)(?=\s*(?:please\s+)?(?:check|test|visit|open|verify|review|browse|inspect)\b)/i;
const NEGATION_PATTERN = /(?<![\w/.-])(?:never|do not|don't|don’t|must not|avoid|skip|without|except|not)(?![\w/-])(?!\s+(?:forget|only|just)\b)/i;
const WRAPPING_START_PATTERN = /^["'`([{<“‘«]+/;
const WRAPPING_END_PATTERN = /["'`)\]}>”’».,;:!?]+$/;
const UNSUPPORTED_ROUTE_PATTERN = /[{}]|\/:/;
const CAMEL_CASE_BOUNDARY_PATTERN = /(?<=\p{Ll})(?=\p{Lu})/gu;
const PATH_SEPARATOR_PATTERN = /[/?&=#]+/;
const WORD_SEPARATOR_PATTERN = /[-_+]+/g;

function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

function isDestructiveWords(accessibleName: string): boolean {
  try {
    assertNotDestructive({ role: "link", accessibleName }, DEFAULT_DESTRUCTIVE_PATTERNS);
    return false;
  } catch (error) {
    if (error instanceof SafetyViolation) {
      return true;
    }
    throw error;
  }
}

export function isDestructivePath(path: string): boolean {
  return path
    .split(PATH_SEPARATOR_PATTERN)
    .map((segment) => decodeSegment(segment).replaceAll(CAMEL_CASE_BOUNDARY_PATTERN, " ").replaceAll(WORD_SEPARATOR_PATTERN, " "))
    .filter((words) => /[\p{L}\p{N}]/u.test(words))
    .some(isDestructiveWords);
}

function toPathname(path: string): string {
  const pathname = decodeSegment(path.split(/[?#]/)[0] ?? "").toLowerCase();
  return pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
}

export function isNegatedPath(path: string, negatedRoutes: readonly string[]): boolean {
  const pathname = toPathname(path);
  return negatedRoutes.map(toPathname).some((negated) => pathname === negated || pathname.startsWith(`${negated}/`));
}

function extractRouteTokens(text: string): string[] {
  return text
    .split(/\s+/)
    .map((token) => token.replace(WRAPPING_START_PATTERN, "").replace(WRAPPING_END_PATTERN, ""))
    .filter((token) => token.startsWith("/") && token.length > 1 && !token.startsWith("//"));
}

function isSupportedRoute(route: string): boolean {
  return !UNSUPPORTED_ROUTE_PATTERN.test(route) && ConcreteRoutePathSchema.safeParse(route).success;
}

export function readCharterIntent(charter: string): CharterIntent {
  const requested: string[] = [];
  const negated: string[] = [];
  for (const clause of charter.split(CLAUSE_BOUNDARY_PATTERN)) {
    const negationIndex = NEGATION_PATTERN.exec(clause)?.index ?? clause.length;
    requested.push(clause.slice(0, negationIndex));
    negated.push(clause.slice(negationIndex));
  }
  const wantedText = requested.join("\n");
  const negatedRoutes = extractRouteTokens(negated.join("\n"));
  const namedRoutes = [...new Set(extractRouteTokens(wantedText))].filter((route) => !isNegatedPath(route, negatedRoutes));
  const routes = namedRoutes.filter((route) => isSupportedRoute(route) && !isDestructivePath(route));
  return { wantedText, routes, negatedRoutes, rejectedRoutes: namedRoutes.filter((route) => !routes.includes(route)) };
}
