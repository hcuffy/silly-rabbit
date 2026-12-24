const DECIMAL_PATTERN = /^\d+(\.\d+)?$/;
const INTEGER_PATTERN = /^\d+$/;

interface NumberRule {
  pattern: RegExp;
  allowsZero: boolean;
  description: string;
}

const POSITIVE_INTEGER: NumberRule = { pattern: INTEGER_PATTERN, allowsZero: false, description: "positive integer" };
const POSITIVE_NUMBER: NumberRule = { pattern: DECIMAL_PATTERN, allowsZero: false, description: "positive number" };
const NON_NEGATIVE_INTEGER: NumberRule = { pattern: INTEGER_PATTERN, allowsZero: true, description: "non-negative integer" };
const NON_NEGATIVE_NUMBER: NumberRule = { pattern: DECIMAL_PATTERN, allowsZero: true, description: "non-negative number" };

function parseStrict(name: string, raw: string, rule: NumberRule): number {
  const parsed = Number(raw);
  if (!rule.pattern.test(raw) || !Number.isFinite(parsed) || (parsed === 0 && !rule.allowsZero)) {
    throw new Error(`${name} must be a ${rule.description}, got "${raw}"`);
  }
  return parsed;
}

export type NumericEnvironment = Readonly<Record<string, string | undefined>>;

export function readOptionalPositiveInteger(environment: NumericEnvironment, name: string): number | undefined {
  const raw = environment[name]?.trim();
  return raw ? parseStrict(name, raw, POSITIVE_INTEGER) : undefined;
}

export function readPositiveInteger(environment: NumericEnvironment, name: string, fallback: number): number {
  return readOptionalPositiveInteger(environment, name) ?? fallback;
}

export function readPositiveNumber(environment: NumericEnvironment, name: string, fallback: number): number {
  const raw = environment[name]?.trim();
  return raw ? parseStrict(name, raw, POSITIVE_NUMBER) : fallback;
}

export function readNonNegativeInteger(environment: NumericEnvironment, name: string, fallback: number): number {
  const raw = environment[name]?.trim();
  return raw ? parseStrict(name, raw, NON_NEGATIVE_INTEGER) : fallback;
}

export function readNonNegativeNumber(environment: NumericEnvironment, name: string, fallback: number): number {
  const raw = environment[name]?.trim();
  return raw ? parseStrict(name, raw, NON_NEGATIVE_NUMBER) : fallback;
}
