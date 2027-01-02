import { assertNotDestructive, ConcreteRoutePathSchema, DEFAULT_DESTRUCTIVE_PATTERNS, SafetyViolation } from "@silly-rabbit/shared";
import type { CharterIntent } from "./types.js";

const VISIT_VERB =
  String.raw`(?:open|visit|go to|navigate to|touch|click(?: on)?|follow` + String.raw`|check|test|access|load|browse|view|use|review|inspect|verify)`;
const VISITING_VERB =
  String.raw`(?:opening|visiting|going to|navigating to|touching|clicking(?: on)?|following` +
  String.raw`|checking|testing|accessing|loading|browsing|viewing|using|reviewing|inspecting|verifying)`;
const NEGATION_PATTERN = new RegExp(
  String.raw`(?<![\w/.-])(?:(?:never|do not|don['’]t|must not)(?:\s+ever)?(?:\s+${VISIT_VERB}(?:\s+(?:or|and))?)+` +
    String.raw`|(?:avoid|skip|without)\s+${VISITING_VERB}|without(?=\s+["'\x60([{<“‘«*_]*\/)|avoid|skip|except|not)(?![\w/-])`,
  "giu",
);
const LEADING_FILLER_PATTERN = /^[\s:]*(?:(?:the|any|a|an)\s+)?(?:(?:page|route|path|url)\s+(?=\/))?/i;
const ROUTE_LIST_SEPARATOR_PATTERN = /[,;|](?=\/)/g;
const LIST_CONNECTOR_PATTERN = /^(?:or|and|nor|the|&|,|\|)$/i;
const LIST_END_PATTERN = /[.;:!?]$/;
const TOKEN_PATTERN = /\S+/g;
const MAX_ROUTE_TOKEN_LENGTH = 2048;
const MAX_NEGATED_NAME_PHRASE_LENGTH = 200;
const WRAPPING_START_PATTERN = /^["'`([{<“‘«*_]+/;
const WRAPPING_END_PATTERN = /(?:['’]s|["'`)\]}>”’».,;:!?|]|(?<![/*_])[*_]+)+$/;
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

function toRoute(token: string): string | undefined {
  if (token.length > MAX_ROUTE_TOKEN_LENGTH) {
    return undefined;
  }
  const route = token.replace(WRAPPING_START_PATTERN, "").replace(WRAPPING_END_PATTERN, "");
  return route.startsWith("/") && route.length > 1 && !route.startsWith("//") ? route : undefined;
}

function readLeadingRouteList(text: string): string[] {
  const routes: string[] = [];
  for (const [token] of text.matchAll(TOKEN_PATTERN)) {
    const route = toRoute(token);
    if (route === undefined && !LIST_CONNECTOR_PATTERN.test(token)) {
      break;
    }
    if (route !== undefined) {
      routes.push(route);
      if (LIST_END_PATTERN.test(token)) {
        break;
      }
    }
  }
  return routes;
}

export function isNegatedName(name: string, negatedPhrases: readonly string[]): boolean {
  const escaped = name.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
  const leadsPhrase = new RegExp(String.raw`^(?:[^.;:!?,\n]*?\s(?:or|nor)\s+(?:the\s+)?)?["'“‘*_]*${escaped}(?![\p{L}\p{N}])`, "iu");
  return negatedPhrases.some((phrase) => leadsPhrase.test(phrase.slice(0, MAX_NEGATED_NAME_PHRASE_LENGTH)));
}

function isSupportedRoute(route: string): boolean {
  return !UNSUPPORTED_ROUTE_PATTERN.test(route) && ConcreteRoutePathSchema.safeParse(route).success;
}

export function readCharterIntent(charter: string): CharterIntent {
  const spacedCharter = charter.replaceAll(ROUTE_LIST_SEPARATOR_PATTERN, ", ");
  const negatedPhrases = [...spacedCharter.matchAll(NEGATION_PATTERN)].map((match) =>
    spacedCharter.slice(match.index + match[0].length).replace(LEADING_FILLER_PATTERN, ""),
  );
  const negatedRoutes = [...new Set(negatedPhrases.flatMap(readLeadingRouteList))];
  const namedRoutes = [...new Set([...spacedCharter.matchAll(TOKEN_PATTERN)].flatMap(([token]) => toRoute(token) ?? []))].filter(
    (route) => !isNegatedPath(route, negatedRoutes),
  );
  const routes = namedRoutes.filter((route) => isSupportedRoute(route) && !isDestructivePath(route));
  return { routes, negatedRoutes, negatedPhrases, rejectedRoutes: namedRoutes.filter((route) => !routes.includes(route)) };
}
