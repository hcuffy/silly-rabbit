const PATTERN_SPECIAL_CHARACTERS = /[.+?^${}()|[\]\\]/g;
const DOUBLE_WILDCARD_SUFFIX = "/**";

function escapePatternText(text: string): string {
  return text.replaceAll(PATTERN_SPECIAL_CHARACTERS, String.raw`\$&`);
}

function buildPatternSource(pattern: string): string {
  const hasDoubleWildcardSuffix = pattern.endsWith(DOUBLE_WILDCARD_SUFFIX);
  const body = hasDoubleWildcardSuffix ? pattern.slice(0, -DOUBLE_WILDCARD_SUFFIX.length) : pattern;
  const source = body
    .split("**")
    .map((section) => section.split("*").map(escapePatternText).join("[^/]*"))
    .join(".*");
  return hasDoubleWildcardSuffix ? `${source}(?:/.*)?` : source;
}

function stripTrailingSlash(path: string): string {
  return path.length > 1 && path.endsWith("/") ? path.slice(0, -1) : path;
}

export function matchesRoutePattern(path: string, pattern: string): boolean {
  return new RegExp(`^${buildPatternSource(stripTrailingSlash(pattern))}$`).test(stripTrailingSlash(path));
}

function collectRoutePaths(url: string): string[] {
  const parsed = new URL(url);
  const hashPath = parsed.hash.startsWith("#/") ? parsed.hash.slice(1).split("?")[0] : undefined;
  return hashPath === undefined ? [parsed.pathname] : [parsed.pathname, hashPath];
}

export function isRouteExcluded(url: string, excludePatterns: readonly string[] | undefined): boolean {
  if (!excludePatterns || excludePatterns.length === 0) {
    return false;
  }
  const paths = collectRoutePaths(url);
  return paths.some((path) => excludePatterns.some((pattern) => matchesRoutePattern(path, pattern)));
}
