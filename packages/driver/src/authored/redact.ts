const MINIMUM_REDACTED_LENGTH = 3;

export function createRedactor(secrets: ReadonlyMap<string, string>): <Value>(value: Value) => Value {
  const replacements = [...secrets]
    .flatMap(([name, secret]) => [...new Set([secret, encodeURIComponent(secret)])].map((needle) => ({ needle, name })))
    .filter(({ needle }) => needle.length >= MINIMUM_REDACTED_LENGTH)
    .sort((left, right) => right.needle.length - left.needle.length);

  const redact = (value: unknown): unknown => {
    if (typeof value === "string") {
      return replacements.reduce((text, { needle, name }) => text.replaceAll(needle, `{{ env.${name} }}`), value);
    }
    if (Array.isArray(value)) {
      return value.map(redact);
    }
    if (typeof value === "object" && value !== null) {
      return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, redact(entry)]));
    }
    return value;
  };

  return <Value>(value: Value): Value => redact(value) as Value;
}
