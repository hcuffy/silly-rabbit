import { REDACTED, redactSensitiveNodes } from "./redactSensitiveNodes.js";

const BOX_ANNOTATION = / \[(?:box|ref)=[^\]]*\]/g;
const LABELLED_SECRET =
  /\b(password|passwort|passcode|secret|token|api[_ -]?key|authorization)(\s*[:=]\s*)(?!\[redacted\])(?:bearer\s+)?[^\s"',;&]+/gi;
const BEARER_TOKEN = /\bbearer\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const JSON_WEB_TOKEN = /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g;
const KEY_SHAPED = /\b(?:(?:sk|pk|rk|xai|key|ghp|gho|ghs|xoxb|xoxp)[-_][A-Za-z0-9_-]{8,}|AKIA[0-9A-Z]{16})/g;
const LONG_HEX = /\b[0-9a-f]{32,}\b/gi;
const MIXED_CASE_TOKEN = /\b(?=[A-Za-z0-9_-]*[a-z])(?=[A-Za-z0-9_-]*[A-Z])(?=[A-Za-z0-9_-]*\d)[A-Za-z0-9_-]{32,}\b/g;
const SHORT_SECRET_LENGTH = 4;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const CARD_CANDIDATE = /\b\d(?:[ -]?\d){12,18}\b/g;

function passesLuhnCheck(candidate: string): boolean {
  const digits = [...candidate.replace(/\D/g, "")].reverse().map(Number);
  const sum = digits.reduce((total, digit, index) => {
    const weighted = index % 2 === 1 ? digit * 2 : digit;
    return total + (weighted > 9 ? weighted - 9 : weighted);
  }, 0);
  return sum % 10 === 0;
}

function escapePattern(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function redactKnownSecrets(text: string, secrets: readonly string[]): string {
  const variants = secrets.flatMap((secret) => [secret, JSON.stringify(secret).slice(1, -1), secret.trim().replace(/\s+/g, " ")]);
  const longestFirst = [...new Set(variants)].filter((secret) => secret.trim().length > 0).toSorted((left, right) => right.length - left.length);
  return longestFirst.reduce((redacted, secret) => {
    const pattern = secret.length < SHORT_SECRET_LENGTH ? new RegExp(`(?<![\\w])${escapePattern(secret)}(?![\\w])`, "g") : secret;
    return redacted.replaceAll(pattern, REDACTED);
  }, text);
}

const SNAPSHOT_LINE = /^(\s*- '?[^\s:'"]+)( "(?:[^"\\]|\\.)*")?((?: \[[^\]]*\])*'?)(:.*)?$/;

export function redactSnapshotValues(snapshot: string, secrets: readonly string[]): string {
  return snapshot
    .split("\n")
    .map((line) =>
      line.replace(SNAPSHOT_LINE, (_match, ...groups: (string | undefined)[]) => {
        const [role = "", name = "", attributes = "", value = ""] = groups.slice(0, 4).map((group) => (typeof group === "string" ? group : ""));
        return [role, redactKnownSecrets(name, secrets), attributes, redactKnownSecrets(value, secrets)].join("");
      }),
    )
    .join("\n");
}

export function redactReadableSnapshot(text: string, secrets: readonly string[] = []): string {
  return redactKnownSecrets(redactSensitiveNodes(text.replace(BOX_ANNOTATION, "")), secrets)
    .replace(BEARER_TOKEN, `Bearer ${REDACTED}`)
    .replace(LABELLED_SECRET, `$1$2${REDACTED}`)
    .replace(JSON_WEB_TOKEN, REDACTED)
    .replace(KEY_SHAPED, REDACTED)
    .replace(LONG_HEX, REDACTED)
    .replace(MIXED_CASE_TOKEN, REDACTED)
    .replace(EMAIL, "[redacted-email]")
    .replace(CARD_CANDIDATE, (candidate) => (passesLuhnCheck(candidate) ? "[redacted-card]" : candidate));
}
