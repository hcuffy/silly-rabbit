import { isOnOrigin, literal, urlExpression, withoutCredentials } from "./code.js";

const ORIGIN_PATTERN = /^(?:\{\{ env\.\w+ \}\}|[a-z][a-z\d+.-]*:\/\/[^/?#]+)/i;
const SCHEME_PATTERN = /^[a-z][a-z\d+.-]*:\/\//i;

export type UrlWriter = (template: string) => string;

export interface UrlWriting {
  baseOrigin: string;
  writeUrl: UrlWriter;
}

export function createUrlWriter(baseUrl: string, startTemplate: string | undefined): UrlWriting {
  const safeBaseUrl = withoutCredentials(baseUrl);
  const baseOrigin = ORIGIN_PATTERN.exec(safeBaseUrl)?.[0] ?? safeBaseUrl;
  const start = withoutCredentials(startTemplate ?? baseUrl);
  const writeAbsoluteOrRooted = (url: string): string => {
    if (url.startsWith("/")) {
      return `resolveUrl(${literal(url)})`;
    }
    const written = urlExpression(url, baseOrigin);
    return written.startsWith("resolveUrl(") ? written : `resolveUrl(${written})`;
  };
  const startsOnBase = !ORIGIN_PATTERN.test(start) || isOnOrigin(start, baseOrigin);
  const writeUrl = (template: string): string => {
    const url = withoutCredentials(template);
    const isStart = url === start && (url.startsWith("/") || ORIGIN_PATTERN.test(url));
    if (isStart || SCHEME_PATTERN.test(url) || (url.startsWith("/") && startsOnBase)) {
      return writeAbsoluteOrRooted(url);
    }
    return `new URL(${literal(url)}, ${writeAbsoluteOrRooted(start)}).href`;
  };
  return { baseOrigin, writeUrl };
}
