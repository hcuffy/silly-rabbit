const AUTHORITY_START_PATTERN = /(?:(?<!\\)\\*\/|(?<!\\)\\+u002f|%((?:25)*)2f)(?:\\*\/|\\+u002f|%\1(?:2f))/gi;
const SCHEME_OR_VALUE_BOUNDARY_PATTERN = /(?::|=|^|[\s"'\x60(<>[{,]|%(?:25)*(?:3a|3d|20|22|27|3c|60))$/i;
const SCHEME_PATTERN = /[a-z][a-z0-9+.-]*(?::|%(?:25)*3a)$/i;
const WRAPPER_PATTERN = /(["'\x60<]|%(?:25)*(?:22|27|3c|60))[a-z][a-z0-9+.-]*(?::|%(?:25)*3a)$/i;
const PARAMETER_VALUE_PATTERN = /(?:=|%(?:25)*3d)(?:[a-z][a-z0-9+.-]*(?::|%(?:25)*3a))?$/i;
const AT_SIGN_PATTERN = /@|%(?:25)*40|\\{1,8}u0040/gi;
const LITERAL_TERMINATORS = String.raw`[\/?#\s]|\\(?!\\{0,7}u0040)`;
const STRING_EXIT = String.raw`(?:["'\x60]|%(?:25)*(?:22|27|60))(?=[,;:)\]}]|%(?:25)*(?:2c|3b|3a|29|5d|7d))`;
const NEXT_PARAMETER = String.raw`&[\w.\[\]%-]*=`;
const ENCODED_TERMINATOR_CODES = "2f|3f|23|20|0a|0d";
const AFTER_CLOSING_WRAPPER = String.raw`(?=$|[\s,;:.+)\]}<>|&=\/?#\\])`;
const QUOTE_PATTERN = /["'<>\x60]|%(?:25)*(?:22|27|3c|3e|60)/i;
const ENCODED_PUNCTUATION_PATTERN = /%(?:25)*(22|27|3a|3c|3e|40|60)/gi;
const USER_AND_PASSWORD_PATTERN = /^[^:"<>\x60]*:/;
const PORT_THEN_QUOTE_PATTERN = /^[^:]*:\d{1,5}(?:[<>]|["'\x60](?:[,;:)\]}<>=|"'\x60]|$))/;
const SCHEMELESS_USERINFO_PATTERN = /^[\w.~%!$&*+,;=:-]+$/;
const SCHEMELESS_HOST_PATTERN = /^[\w.[\]:%-]+(?:$|["'<>\x60),;&])/;
const BOUNDARY_LOOKBEHIND = 64;

interface Range {
  start: number;
  end: number;
}

interface AuthorityContext {
  encodingDepth: number;
  isParameterValue: boolean;
  wrapper: string | undefined;
}

interface AtSign {
  userinfo: string;
  length: number;
}

function closingWrapperPattern(wrapper: string): string {
  const closing = wrapper === "<" ? ">" : wrapper.replace(/3c$/i, "3e");
  return `${closing}${AFTER_CLOSING_WRAPPER}`;
}

function terminatorPattern({ encodingDepth, isParameterValue, wrapper }: AuthorityContext): RegExp {
  const alternatives = [LITERAL_TERMINATORS, STRING_EXIT];
  if (encodingDepth > 0) {
    const prefix = `%(?:25){0,${encodingDepth - 1}}`;
    alternatives.push("&", `${prefix}(?:${ENCODED_TERMINATOR_CODES})`, String.raw`${prefix}26[\w.\[\]-]*${prefix}3d`);
  } else if (isParameterValue) {
    alternatives.push(NEXT_PARAMETER);
  }
  if (wrapper) {
    alternatives.push(closingWrapperPattern(wrapper));
  }
  return new RegExp(alternatives.join("|"), "gi");
}

function lastAtSignOf(authority: string): AtSign | undefined {
  const match = [...authority.matchAll(AT_SIGN_PATTERN)].at(-1);
  return match ? { userinfo: authority.slice(0, match.index), length: match.index + match[0].length } : undefined;
}

function isPlausibleUserinfo(userinfo: string): boolean {
  if (!QUOTE_PATTERN.test(userinfo)) {
    return true;
  }
  const decoded = userinfo.replace(ENCODED_PUNCTUATION_PATTERN, (_, code: string) => String.fromCharCode(Number.parseInt(code, 16)));
  return USER_AND_PASSWORD_PATTERN.test(decoded) && !PORT_THEN_QUOTE_PATTERN.test(decoded);
}

function schemeUserinfoLength(authority: string): number | undefined {
  const widest = lastAtSignOf(authority);
  if (widest && isPlausibleUserinfo(widest.userinfo)) {
    return widest.length;
  }
  const quoteStart = authority.search(QUOTE_PATTERN);
  return quoteStart < 0 ? undefined : lastAtSignOf(authority.slice(0, quoteStart))?.length;
}

function schemelessUserinfoLength(authority: string): number | undefined {
  const atSign = lastAtSignOf(authority);
  const isUrlShaped = atSign && SCHEMELESS_USERINFO_PATTERN.test(atSign.userinfo) && SCHEMELESS_HOST_PATTERN.test(authority.slice(atSign.length));
  return isUrlShaped ? atSign.length : undefined;
}

function userinfoRange(text: string, match: RegExpExecArray): Range | undefined {
  const [slashes, encodingPrefix] = match;
  const before = text.slice(Math.max(0, match.index - BOUNDARY_LOOKBEHIND), match.index);
  if (!SCHEME_OR_VALUE_BOUNDARY_PATTERN.test(before)) {
    return undefined;
  }
  const start = match.index + slashes.length;
  const terminator = terminatorPattern({
    encodingDepth: encodingPrefix === undefined ? 0 : encodingPrefix.length / 2 + 1,
    isParameterValue: PARAMETER_VALUE_PATTERN.test(before),
    wrapper: WRAPPER_PATTERN.exec(before)?.[1],
  });
  terminator.lastIndex = start;
  const authority = text.slice(start, terminator.exec(text)?.index ?? text.length);
  const length = SCHEME_PATTERN.test(before) ? schemeUserinfoLength(authority) : schemelessUserinfoLength(authority);
  return length === undefined ? undefined : { start, end: start + length };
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

export function redactStoredCredentials<T>(value: T, preservedKeys: readonly string[] = []): T {
  if (typeof value === "string") {
    return redactUrlCredentials(value) as T;
  }
  if (Array.isArray(value)) {
    return value.map((item: unknown) => redactStoredCredentials(item, preservedKeys)) as T;
  }
  if (isPlainObject(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, preservedKeys.includes(key) ? item : redactStoredCredentials(item, preservedKeys)]),
    ) as T;
  }
  return value;
}

export function credentialFreeCollection<T extends object>(collection: T, preservedKeys: readonly string[] = []): T {
  return new Proxy(collection, {
    get(target, property) {
      const member: unknown = Reflect.get(target, property, target);
      if (typeof member !== "function") {
        return member;
      }
      return (...parameters: unknown[]): unknown => Reflect.apply(member, target, redactStoredCredentials(parameters, preservedKeys));
    },
  });
}
