export function reviveDates<T extends Record<string, unknown>>(raw: T, dateKeys: readonly string[]): T {
  const revived: Record<string, unknown> = { ...raw };
  for (const key of dateKeys) {
    const value = revived[key];
    if (typeof value === "string") {
      revived[key] = new Date(value);
    }
  }
  return revived as T;
}
