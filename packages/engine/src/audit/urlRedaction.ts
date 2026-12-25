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
  "refresh_token",
  "id_token",
  "client_secret",
  "auth_code",
  "reset_code",
  "sig",
  "signature",
  "session",
]);

const REDACTED_VALUE = "[redacted]";

interface FragmentParameters {
  prefix: string;
  parameters: URLSearchParams;
}

function fragmentParametersOf(url: URL): FragmentParameters | undefined {
  const fragment = url.hash.slice(1);
  const queryStart = fragment.indexOf("?");
  if (queryStart >= 0) {
    return { prefix: fragment.slice(0, queryStart + 1), parameters: new URLSearchParams(fragment.slice(queryStart + 1)) };
  }
  return fragment.includes("=") ? { prefix: "", parameters: new URLSearchParams(fragment) } : undefined;
}

function isSensitiveName(name: string): boolean {
  return SENSITIVE_QUERY_PARAMETER_NAMES.has(name.toLowerCase());
}

export function sensitiveQueryParameterNames(rawUrl: string): string[] {
  const url = parseUrl(rawUrl);
  if (!url) {
    return [];
  }
  const names = new Set<string>();
  const collections = [url.searchParams, fragmentParametersOf(url)?.parameters];
  for (const parameters of collections) {
    for (const [name, value] of parameters ?? []) {
      if (value !== "" && isSensitiveName(name)) {
        names.add(name.toLowerCase());
      }
    }
  }
  return [...names];
}

function redactParameters(parameters: URLSearchParams, additionalNames: ReadonlySet<string>): boolean {
  let changed = false;
  for (const name of new Set(parameters.keys())) {
    if (isSensitiveName(name) || additionalNames.has(name.toLowerCase())) {
      parameters.set(name, REDACTED_VALUE);
      changed = true;
    }
  }
  return changed;
}

export function redactSensitiveQueryValues(rawUrl: string, additionalNames: ReadonlySet<string> = new Set()): string {
  const url = parseUrl(rawUrl);
  if (!url) {
    return rawUrl;
  }
  const userinfoChanged = url.username !== "" || url.password !== "";
  url.username = "";
  url.password = "";
  const queryChanged = redactParameters(url.searchParams, additionalNames);
  const fragment = fragmentParametersOf(url);
  const fragmentChanged = fragment !== undefined && redactParameters(fragment.parameters, additionalNames);
  if (fragment && fragmentChanged) {
    url.hash = `${fragment.prefix}${fragment.parameters.toString()}`;
  }
  return queryChanged || fragmentChanged || userinfoChanged ? url.toString() : rawUrl;
}
