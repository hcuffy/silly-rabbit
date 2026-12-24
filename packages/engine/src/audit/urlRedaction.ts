export function parseUrl(rawUrl: string): URL | undefined {
  try {
    return new URL(rawUrl);
  } catch {
    return undefined;
  }
}

export function originOf(rawUrl: string): string {
  return parseUrl(rawUrl)?.origin ?? rawUrl;
}

export function redactUrl(rawUrl: string): string {
  const url = parseUrl(rawUrl);
  return url ? `${url.origin}${url.pathname}` : "[unparseable url]";
}

const SENSITIVE_QUERY_PARAMETER_NAMES: ReadonlySet<string> = new Set([
  "token",
  "api_key",
  "apikey",
  "secret",
  "password",
  "jwt",
  "access_token",
  "auth",
]);

export function sensitiveQueryParameterNames(rawUrl: string): string[] {
  const url = parseUrl(rawUrl);
  if (!url) {
    return [];
  }
  const names = new Set<string>();
  for (const [name, value] of url.searchParams) {
    if (value !== "" && SENSITIVE_QUERY_PARAMETER_NAMES.has(name.toLowerCase())) {
      names.add(name.toLowerCase());
    }
  }
  return [...names];
}

const REDACTED_VALUE = "[redacted]";

export function redactSensitiveQueryValues(rawUrl: string): string {
  const url = parseUrl(rawUrl);
  if (!url) {
    return rawUrl;
  }
  let changed = false;
  for (const name of new Set(url.searchParams.keys())) {
    if (SENSITIVE_QUERY_PARAMETER_NAMES.has(name.toLowerCase())) {
      url.searchParams.set(name, REDACTED_VALUE);
      changed = true;
    }
  }
  return changed ? url.toString() : rawUrl;
}
