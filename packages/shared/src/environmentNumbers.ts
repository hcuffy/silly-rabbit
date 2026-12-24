const DECIMAL_PATTERN = /^\d+(\.\d+)?$/;
const INTEGER_PATTERN = /^\d+$/;

function parseStrict(name: string, raw: string, pattern: RegExp): number {
  const parsed = Number(raw);
  if (!pattern.test(raw) || !Number.isFinite(parsed) || parsed <= 0) {
    const kind = pattern === INTEGER_PATTERN ? "integer" : "number";
    throw new Error(`${name} must be a positive ${kind}, got "${raw}"`);
  }
  return parsed;
}

export type NumericEnvironment = Readonly<Record<string, string | undefined>>;

export function readOptionalPositiveInteger(environment: NumericEnvironment, name: string): number | undefined {
  const raw = environment[name]?.trim();
  return raw ? parseStrict(name, raw, INTEGER_PATTERN) : undefined;
}

export function readPositiveInteger(environment: NumericEnvironment, name: string, fallback: number): number {
  return readOptionalPositiveInteger(environment, name) ?? fallback;
}

export function readPositiveNumber(environment: NumericEnvironment, name: string, fallback: number): number {
  const raw = environment[name]?.trim();
  return raw ? parseStrict(name, raw, DECIMAL_PATTERN) : fallback;
}
