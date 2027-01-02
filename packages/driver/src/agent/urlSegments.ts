interface UrlParts {
  segments: string[];
  pairs: Array<[string, string]>;
}

function decode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

function splitParts(path: string, query: string): UrlParts {
  return { segments: path.split("/").filter(Boolean).map(decode), pairs: [...new URLSearchParams(query)] };
}

function parseReference(reference: string): UrlParts {
  const [path = "", ...query] = reference.split("?");
  const isPairsOnly = query.length === 0 && path.includes("=") && !path.includes("/");
  return isPairsOnly ? splitParts("", path) : splitParts(path, query.join("?"));
}

function routesOf(url: URL): UrlParts[] {
  const page = splitParts(url.pathname, url.search);
  return /^#!?\//.test(url.hash) ? [page, parseReference(url.hash.replace(/^#!?/, ""))] : [page];
}

function containsRun(segments: readonly string[], wanted: readonly string[]): boolean {
  return wanted.length === 0 || segments.some((_, start) => wanted.every((segment, offset) => segments[start + offset] === segment));
}

export function isUsableUrlFragment(fragment: string): boolean {
  const { segments, pairs } = parseReference(fragment.replace(/^#!?/, ""));
  return segments.length > 0 || pairs.length > 0;
}

export function urlContainsSegments(url: string, fragment: string): boolean {
  const parsed = new URL(url);
  const isHashRoute = fragment.startsWith("#");
  const wanted = parseReference(fragment.replace(/^#!?/, ""));
  const routes = routesOf(parsed).slice(isHashRoute ? 1 : 0);
  return routes.some(
    (route) =>
      containsRun(route.segments, wanted.segments) &&
      wanted.pairs.every(([key, value]) => route.pairs.some(([name, actual]) => name === key && actual === value)),
  );
}
