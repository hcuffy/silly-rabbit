const AUTHORITY_START_PATTERN = /(?:\\*\/|%((?:25)*)2f)(?:\\*\/|%\1(?:2f))/gi;
const SCHEME_OR_VALUE_BOUNDARY_PATTERN = /(?::|=|^|[\s"'\x60(<>[{,]|%(?:25)*(?:3a|3d|20|22))$/i;
const PARAMETER_VALUE_PATTERN = /(?:=|%(?:25)*3d)(?:[a-z][a-z0-9+.-]*(?::|%(?:25)*3a))?$/i;
const AT_SIGN_PATTERN = /@|%(?:25)*40/gi;
const LITERAL_TERMINATORS = String.raw`[\/?#\\\s"'<>\x60]`;
const NEXT_PARAMETER = String.raw`&[\w.\[\]%-]*=`;
const ENCODED_TERMINATOR_CODES = "2f|3f|23|26|20|22|27|3c|3e|0a|0d";
const BOUNDARY_LOOKBEHIND = 64;

interface Range {
  start: number;
  end: number;
}

function terminatorPattern(encodingDepth: number, isParameterValue: boolean): RegExp {
  const alternatives = [LITERAL_TERMINATORS];
  if (encodingDepth > 0) {
    alternatives.push("&", `%(?:25){0,${encodingDepth - 1}}(?:${ENCODED_TERMINATOR_CODES})`);
  } else if (isParameterValue) {
    alternatives.push(NEXT_PARAMETER);
  }
  return new RegExp(alternatives.join("|"), "gi");
}

function userinfoRange(text: string, match: RegExpExecArray): Range | undefined {
  const [slashes, encodingPrefix] = match;
  const before = text.slice(Math.max(0, match.index - BOUNDARY_LOOKBEHIND), match.index);
  if (!SCHEME_OR_VALUE_BOUNDARY_PATTERN.test(before)) {
    return undefined;
  }
  const start = match.index + slashes.length;
  const encodingDepth = encodingPrefix === undefined ? 0 : encodingPrefix.length / 2 + 1;
  const terminator = terminatorPattern(encodingDepth, PARAMETER_VALUE_PATTERN.test(before));
  terminator.lastIndex = start;
  const authority = text.slice(start, terminator.exec(text)?.index ?? text.length);
  const lastAtSign = [...authority.matchAll(AT_SIGN_PATTERN)].at(-1);
  return lastAtSign ? { start, end: start + lastAtSign.index + lastAtSign[0].length } : undefined;
}

export function redactUrlCredentials(text: string): string {
  const ranges = [...text.matchAll(AUTHORITY_START_PATTERN)].flatMap((match) => userinfoRange(text, match) ?? []);
  let redacted = "";
  let copiedUpTo = 0;
  for (const { start, end } of ranges) {
    redacted += text.slice(copiedUpTo, start);
    copiedUpTo = end;
  }
  return redacted + text.slice(copiedUpTo);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object") {
    return false;
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

export function redactStoredCredentials<T>(value: T): T {
  if (typeof value === "string") {
    return redactUrlCredentials(value) as T;
  }
  if (Array.isArray(value)) {
    return value.map((item: unknown) => redactStoredCredentials(item)) as T;
  }
  if (isPlainObject(value)) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, redactStoredCredentials(item)])) as T;
  }
  return value;
}

export function credentialFreeCollection<T extends object>(collection: T): T {
  return new Proxy(collection, {
    get(target, property) {
      const member: unknown = Reflect.get(target, property, target);
      if (typeof member !== "function") {
        return member;
      }
      return (...parameters: unknown[]): unknown => Reflect.apply(member, target, redactStoredCredentials(parameters));
    },
  });
}
