import { literal, urlExpression } from "./code.js";

const ORIGIN_PATTERN = /^(?:\{\{ env\.\w+ \}\}|[a-z][a-z\d+.-]*:\/\/[^/?#]+)/i;

export type UrlWriter = (template: string) => string;

export interface UrlWriting {
  baseOrigin: string;
  writeUrl: UrlWriter;
}

export function createUrlWriter(baseUrl: string, startTemplate: string | undefined): UrlWriting {
  const baseOrigin = ORIGIN_PATTERN.exec(baseUrl)?.[0] ?? baseUrl;
  const start = startTemplate ?? baseUrl;
  const isAbsolute = (url: string): boolean => ORIGIN_PATTERN.test(url);
  const writeAbsoluteOrRooted = (url: string): string => {
    if (url.startsWith("/")) {
      return `resolveUrl(${literal(url)})`;
    }
    const written = urlExpression(url, baseOrigin);
    return written.startsWith("resolveUrl(") ? written : `resolveUrl(${written})`;
  };
  const startsOnBase = !isAbsolute(start) || start === baseOrigin || start.startsWith(`${baseOrigin}/`);
  const writeUrl = (template: string): string => {
    if (isAbsolute(template) || (template.startsWith("/") && startsOnBase)) {
      return writeAbsoluteOrRooted(template);
    }
    return template === start && template.startsWith("/")
      ? writeAbsoluteOrRooted(start)
      : `new URL(${literal(template)}, ${writeAbsoluteOrRooted(start)}).href`;
  };
  return { baseOrigin, writeUrl };
}
