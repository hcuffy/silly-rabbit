const MINIMUM_SECRET_LENGTH = 8;
const KEY_SHAPED_PATTERN = /\b(?:sk|xai|key)-[A-Za-z0-9_-]{8,}/g;
const REDACTED = "[redacted]";

export function redactSecrets(text: string, secrets: readonly string[]): string {
  let redacted = text;
  for (const secret of secrets) {
    if (secret.length >= MINIMUM_SECRET_LENGTH) {
      redacted = redacted.split(secret).join(REDACTED);
    }
  }
  return redacted.replaceAll(KEY_SHAPED_PATTERN, REDACTED);
}
