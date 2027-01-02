import type { Baseline } from "@silly-rabbit/shared";

export const IGNORED_TEXT_ENVIRONMENT_VARIABLE = "IGNORE_TEXT_PATTERNS";
const IGNORED_TEXT_PLACEHOLDER = "<IGNORED>";

function parsePatternList(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

export function readIgnoredTextPatterns(environment: NodeJS.ProcessEnv): RegExp[] {
  const raw = environment[IGNORED_TEXT_ENVIRONMENT_VARIABLE]?.trim();
  if (!raw) {
    return [];
  }
  const sources = parsePatternList(raw);
  if (!Array.isArray(sources) || !sources.every((source) => typeof source === "string" && source !== "")) {
    throw new Error(`${IGNORED_TEXT_ENVIRONMENT_VARIABLE} must be a JSON array of regular expressions, such as ["Visitors: [0-9]+"]`);
  }
  return sources.map((source) => new RegExp(source as string, "g"));
}

export function ignoreText(text: string, patterns: readonly RegExp[]): string;
export function ignoreText(text: string | undefined, patterns: readonly RegExp[]): string | undefined;
export function ignoreText(text: string | undefined, patterns: readonly RegExp[]): string | undefined {
  return text === undefined ? undefined : patterns.reduce((current, pattern) => current.replace(pattern, IGNORED_TEXT_PLACEHOLDER), text);
}

export function ignoreTextInBaseline(baseline: Baseline, patterns: readonly RegExp[]): Baseline {
  return {
    ...baseline,
    textSnapshot: ignoreText(baseline.textSnapshot, patterns),
    alternateStates: baseline.alternateStates?.map((state) => ({ ...state, textSnapshot: ignoreText(state.textSnapshot, patterns) })),
  };
}
