import { normalizeUrl } from "../screenId.js";
import type { AuditSignal } from "./auditSignal.js";
import { originOf, parseUrl, redactUrl, sensitiveQueryParameterNames } from "./urlRedaction.js";

export interface DocumentResponseInput {
  url: string;
  headers: Readonly<Record<string, string>>;
}

function securitySignal(fields: Omit<AuditSignal, "category">): AuditSignal {
  return { category: "SECURITY", ...fields };
}

function isLoopbackHost(url: URL): boolean {
  return url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]";
}

function lowercaseHeaders(headers: Readonly<Record<string, string>>): Map<string, string> {
  return new Map(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]));
}

const SERVER_VERSION_PATTERN = /\d+\.\d+|\/\d/;
const MAX_HEADER_VALUE_LENGTH = 80;

function missingHeaderSignals(url: URL, headers: Map<string, string>): AuditSignal[] {
  const { origin } = url;
  const signals: AuditSignal[] = [];
  const contentSecurityPolicy = headers.get("content-security-policy");
  if (contentSecurityPolicy === undefined) {
    signals.push(
      securitySignal({
        origin: origin,
        rule: "csp-missing",
        severity: "MEDIUM",
        signature: `csp-missing:${origin}`,
        summary: `Content-Security-Policy header is missing on ${origin}`,
      }),
    );
  }
  const contentTypeOptions = headers.get("x-content-type-options");
  if (contentTypeOptions === undefined || !contentTypeOptions.toLowerCase().includes("nosniff")) {
    signals.push(
      securitySignal({
        origin: origin,
        rule: "content-type-options-missing",
        severity: "LOW",
        signature: `content-type-options-missing:${origin}`,
        summary: `X-Content-Type-Options is ${contentTypeOptions === undefined ? "missing" : "not nosniff"} on ${origin}`,
      }),
    );
  }
  const hasFrameAncestors = /frame-ancestors/i.test(contentSecurityPolicy ?? "");
  if (!headers.has("x-frame-options") && !hasFrameAncestors) {
    signals.push(
      securitySignal({
        origin: origin,
        rule: "frame-protection-missing",
        severity: "MEDIUM",
        signature: `frame-protection-missing:${origin}`,
        summary: `Neither X-Frame-Options nor a CSP frame-ancestors directive is set on ${origin}`,
      }),
    );
  }
  if (url.protocol === "https:" && !headers.has("strict-transport-security")) {
    signals.push(
      securitySignal({
        origin: origin,
        rule: "hsts-missing",
        severity: "MEDIUM",
        signature: `hsts-missing:${origin}`,
        summary: `Strict-Transport-Security header is missing on ${origin}`,
      }),
    );
  }
  if (!headers.has("referrer-policy")) {
    signals.push(
      securitySignal({
        origin: origin,
        rule: "referrer-policy-missing",
        severity: "LOW",
        signature: `referrer-policy-missing:${origin}`,
        summary: `Referrer-Policy header is missing on ${origin}`,
      }),
    );
  }
  return signals;
}

function disclosureSignals(origin: string, headers: Map<string, string>): AuditSignal[] {
  const signals: AuditSignal[] = [];
  const poweredBy = headers.get("x-powered-by");
  if (poweredBy !== undefined) {
    signals.push(
      securitySignal({
        origin: origin,
        rule: "x-powered-by-disclosure",
        severity: "LOW",
        signature: `x-powered-by-disclosure:${origin}`,
        summary: `X-Powered-By header discloses "${poweredBy.slice(0, MAX_HEADER_VALUE_LENGTH)}" on ${origin}`,
      }),
    );
  }
  const server = headers.get("server");
  if (server !== undefined && SERVER_VERSION_PATTERN.test(server)) {
    signals.push(
      securitySignal({
        origin: origin,
        rule: "server-version-disclosure",
        severity: "LOW",
        signature: `server-version-disclosure:${origin}`,
        summary: `Server header discloses version "${server.slice(0, MAX_HEADER_VALUE_LENGTH)}" on ${origin}`,
      }),
    );
  }
  return signals;
}

export function documentRoute(url: string): string {
  const [withoutFragment = ""] = normalizeUrl(url).split("#");
  return withoutFragment === new URL(url).origin ? `${withoutFragment}/` : withoutFragment;
}

export function evaluateDocumentHeaders(input: DocumentResponseInput): AuditSignal[] {
  const url = parseUrl(input.url);
  if (!url || (url.protocol !== "https:" && url.protocol !== "http:")) {
    return [];
  }
  const headers = lowercaseHeaders(input.headers);
  const missing = missingHeaderSignals(url, headers).filter((signal) => !(signal.rule === "hsts-missing" && isLoopbackHost(url)));
  const route = documentRoute(input.url);
  return [...missing, ...disclosureSignals(url.origin, headers)].map((signal) => ({ ...signal, route }));
}

export interface CookieFlags {
  name: string;
  httpOnly: boolean;
  secure: boolean;
  sameSite: "Strict" | "Lax" | "None";
}

const AUTH_COOKIE_PATTERN = /sess|auth|token|jwt|login|sso|remember|(^|[_.-])sid($|[_.-])/i;

const SCRIPT_READABLE_COOKIE_PATTERN = /csrf|xsrf/i;

export function isAuthLikeCookieName(name: string): boolean {
  return AUTH_COOKIE_PATTERN.test(name) && !SCRIPT_READABLE_COOKIE_PATTERN.test(name);
}

export function evaluateCookies(pageUrl: string, cookies: readonly CookieFlags[]): AuditSignal[] {
  const origin = originOf(pageUrl);
  const isHttps = parseUrl(pageUrl)?.protocol === "https:";
  const signals: AuditSignal[] = [];
  for (const cookie of cookies) {
    const authLike = isAuthLikeCookieName(cookie.name);
    if (authLike && !cookie.httpOnly) {
      signals.push(
        securitySignal({
          origin: origin,
          rule: "cookie-missing-httponly",
          severity: "MEDIUM",
          signature: `cookie-missing-httponly:${origin}:${cookie.name}`,
          summary: `Session-looking cookie "${cookie.name}" is readable by scripts (no HttpOnly flag) on ${origin}`,
        }),
      );
    }
    if (isHttps && !cookie.secure) {
      signals.push(
        securitySignal({
          origin: origin,
          rule: "cookie-missing-secure",
          severity: authLike ? "MEDIUM" : "LOW",
          signature: `cookie-missing-secure:${origin}:${cookie.name}`,
          summary: `Cookie "${cookie.name}" is set without the Secure flag on HTTPS origin ${origin}`,
        }),
      );
    }
    if (cookie.sameSite === "None" && !cookie.secure) {
      signals.push(
        securitySignal({
          origin: origin,
          rule: "cookie-samesite-none-insecure",
          severity: "MEDIUM",
          signature: `cookie-samesite-none-insecure:${origin}:${cookie.name}`,
          summary: `Cookie "${cookie.name}" uses SameSite=None without Secure on ${origin}`,
        }),
      );
    }
  }
  return signals;
}

export function evaluateMixedContent(documentUrl: string, requestUrl: string): AuditSignal | undefined {
  if (parseUrl(documentUrl)?.protocol !== "https:" || parseUrl(requestUrl)?.protocol !== "http:") {
    return undefined;
  }
  const redactedRequest = redactUrl(requestUrl);
  return securitySignal({
    origin: originOf(documentUrl),
    rule: "mixed-content",
    severity: "MEDIUM",
    signature: `mixed-content:${originOf(documentUrl)}:${redactedRequest}`,
    summary: `HTTPS page ${redactUrl(documentUrl)} loads insecure subresource ${redactedRequest}`,
  });
}

export function evaluateSensitiveQuery(url: string): AuditSignal[] {
  const parsed = parseUrl(url);
  if (!parsed) {
    return [];
  }
  const location = `${parsed.origin}${parsed.pathname}`;
  return sensitiveQueryParameterNames(url).map((name) =>
    securitySignal({
      origin: parsed.origin,
      rule: "sensitive-query-param",
      severity: "MEDIUM",
      signature: `sensitive-query-param:${location}:${name}`,
      summary: `Sensitive query parameter "${name}" appears in the URL of ${parsed.pathname} (value redacted)`,
    }),
  );
}

export function evaluateOpenerLinks(pageUrl: string, linkCount: number): AuditSignal | undefined {
  if (linkCount === 0) {
    return undefined;
  }
  return securitySignal({
    origin: originOf(pageUrl),
    rule: "reverse-tabnabbing",
    severity: "LOW",
    signature: `reverse-tabnabbing:${redactUrl(pageUrl)}`,
    summary: `${linkCount} link(s) on ${redactUrl(pageUrl)} open a new tab with an explicit rel="opener" and no noopener/noreferrer`,
  });
}
