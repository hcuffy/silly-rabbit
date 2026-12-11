export function hostMatchesDomainPattern(hostname: string, pattern: string): boolean {
  const host = hostname.toLowerCase();
  const normalizedPattern = pattern.toLowerCase();
  if (normalizedPattern.startsWith("*.")) {
    return host.endsWith(normalizedPattern.slice(1));
  }
  return host === normalizedPattern;
}

export function hostMatchesAnyDomainPattern(hostname: string, patterns: readonly string[]): boolean {
  return patterns.some((pattern) => hostMatchesDomainPattern(hostname, pattern));
}
