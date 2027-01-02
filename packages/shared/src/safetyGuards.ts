export type SafetyGuardName = "ALLOWLIST" | "PROD_URL" | "DESTRUCTIVE_ACTION" | "SCENARIO_ALLOWLIST";

export class SafetyViolation extends Error {
  readonly guard: SafetyGuardName;

  constructor(guard: SafetyGuardName, message: string) {
    super(message);
    this.name = "SafetyViolation";
    this.guard = guard;
  }
}

export interface ActionDescriptor {
  role: string;
  accessibleName: string;
  targetUrl?: string;
}

export function parseAllowedDomains(environmentValue: string | undefined): string[] {
  return (environmentValue ?? "")
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry.length > 0);
}

function escapeRegExpChars(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function parseProductionUrlPatterns(environmentValue: string | undefined): RegExp[] {
  return (environmentValue ?? "")
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry.length > 0)
    .map(toHostPattern);
}

function toHostPattern(entry: string): RegExp {
  if (entry.startsWith("*.")) {
    return new RegExp(`^(?:[^.]+\\.)+${escapeRegExpChars(entry.slice(2))}$`, "i");
  }
  return new RegExp(`^(?:www\\.)?${escapeRegExpChars(entry)}$`, "i");
}

const BUILT_IN_PRODUCTION_HOST_PATTERN = /(?:^|\.)(?:prod|production)(?=\.|:|$)/i;

export const DEFAULT_DESTRUCTIVE_PATTERNS: readonly string[] = [
  "delete",
  "remove",
  "pay",
  "buy",
  "purchase",
  "confirm",
  "cancel",
  "charge",
  "submit order",
  "place order",
  "send",
  "transfer",
  "archive",
  "deactivate",
  "revoke",
  "destroy",
  "refund",
  "checkout",
  "purge",
  "terminate",
  "close account",
  "unsubscribe",
  "logout",
  "log out",
  "log-out",
  "signout",
  "sign out",
  "sign-out",
  "reset all",
  "reset data",
  "reset database",
  "reset account",
  "factory reset",
  "erase all",
  "wipe",
  "abmelden",
  "ausloggen",
  "alle daten zurücksetzen",
  "werkseinstellungen",
  "löschen",
  "löschung",
  "entfernen",
  "bezahlen",
  "kaufen",
  "bestellen",
  "bestätigen",
  "konto schließen",
  "konto schliessen",
  "stornieren",
  "kündigen",
  "senden",
  "überweisen",
  "übertragen",
  "archivieren",
  "deaktivieren",
  "widerrufen",
  "beenden",
];

const ACTIONABLE_ROLES: ReadonlySet<string> = new Set([
  "button",
  "link",
  "menuitem",
  "menuitemcheckbox",
  "menuitemradio",
  "option",
  "tab",
  "switch",
  "checkbox",
  "radio",
  "listitem",
  "treeitem",
]);

function normalizeText(text: string): string {
  return text.normalize("NFC");
}

function toWordBoundaryPattern(phrase: string): RegExp {
  const escaped = escapeRegExpChars(normalizeText(phrase)).replace(/\s+/g, "\\s+");
  return new RegExp(`(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`, "iu");
}

function hasReadableLabel(accessibleName: string): boolean {
  return /[\p{L}\p{N}]/u.test(accessibleName.replaceAll(/[\uE000-\uF8FF]/gu, ""));
}

export function assertAllowedUrl(url: string, allowedHosts: readonly string[]): void {
  const host = new URL(url).host.toLowerCase();
  const allowed = new Set(allowedHosts.map((entry) => entry.toLowerCase()));
  if (!allowed.has(host)) {
    throw new SafetyViolation("ALLOWLIST", `host "${host}" is not on the domain allowlist (url: ${url})`);
  }
}

export function assertNotProductionUrl(url: string, productionUrlPatterns: readonly RegExp[]): void {
  const { host, hostname } = new URL(url);
  const candidates = [hostname.replace(/\.$/, ""), host].map((candidate) => candidate.toLowerCase());
  const matched = [BUILT_IN_PRODUCTION_HOST_PATTERN, ...productionUrlPatterns].find((pattern) =>
    candidates.some((candidate) => pattern.test(candidate)),
  );
  if (matched) {
    throw new SafetyViolation("PROD_URL", `host "${host}" matches a production-url pattern (${matched.source})`);
  }
}

export function buildNavigationAllowedCheck(
  allowedHosts: readonly string[],
  productionUrlPatterns: readonly RegExp[],
): (url: string) => { allowed: true } | { allowed: false; reason: string } {
  return (url) => {
    try {
      assertAllowedUrl(url, allowedHosts);
      assertNotProductionUrl(url, productionUrlPatterns);
      return { allowed: true };
    } catch (error) {
      return { allowed: false, reason: error instanceof Error ? error.message : String(error) };
    }
  };
}

function decodeUrlText(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

function toUrlWords(targetUrl: string): string {
  const parsed = URL.canParse(targetUrl) ? new URL(targetUrl) : undefined;
  const location = parsed ? `${parsed.pathname} ${parsed.search} ${parsed.hash}` : targetUrl;
  return normalizeText(decodeUrlText(location))
    .replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2")
    .replace(/[^\p{L}\p{N}]+/gu, " ");
}

function findDestructivePhrase(text: string, destructivePatterns: readonly string[]): string | undefined {
  return destructivePatterns.find((phrase) => toWordBoundaryPattern(phrase).test(text));
}

export function assertNotDestructive(action: ActionDescriptor, destructivePatterns: readonly string[] = DEFAULT_DESTRUCTIVE_PATTERNS): void {
  const accessibleName = normalizeText(action.accessibleName);
  if (ACTIONABLE_ROLES.has(action.role.toLowerCase()) && !hasReadableLabel(accessibleName)) {
    throw new SafetyViolation(
      "DESTRUCTIVE_ACTION",
      `action "${action.accessibleName}" (role: ${action.role}) has no readable accessible name — ` +
        "an unnamed or icon-only control cannot be verified as safe, refusing",
    );
  }

  const matched = findDestructivePhrase(accessibleName, destructivePatterns);
  if (matched) {
    throw new SafetyViolation(
      "DESTRUCTIVE_ACTION",
      `action "${action.accessibleName}" (role: ${action.role}) matches destructive pattern "${matched}"`,
    );
  }

  const matchedInUrl = action.targetUrl ? findDestructivePhrase(toUrlWords(action.targetUrl), destructivePatterns) : undefined;
  if (matchedInUrl) {
    throw new SafetyViolation("DESTRUCTIVE_ACTION", `target url "${action.targetUrl}" matches destructive pattern "${matchedInUrl}"`);
  }
}
