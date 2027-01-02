import { findAllNodes, parseAriaSnapshot, type AriaNode } from "./ariaTree.js";
import { originOf } from "./audit/urlRedaction.js";
import { redactReadableSnapshot } from "./redactReadableSnapshot.js";
import { maskVisibleText } from "./textSnapshot.js";
import type { CapturedObservation, FindingDraft } from "./types.js";

export const ERROR_ALERT_RULE = "error-alert";

const ANNOUNCING_ROLES = new Set(["alert", "status"]);
const ERROR_TERMS = [
  "errors?|fail(?:s|ed|ures?)?|declined|denied|rejected|unable|unsuccessful|could not|couldn['’]t|cannot|can['’]t|went wrong",
  "not (?:saved|sent|found|available)|unavailable|expired|invalid|forbidden|unauthori[sz]ed|timed out|fehler|abgelehnt|fehlgeschlagen",
  "(?:was|were|is|are|been|connection|session|data) lost",
].join("|");
const ERROR_WORDING = new RegExp(`\\b(?:${ERROR_TERMS})\\b|nicht möglich`, "i");
const HARMLESS_WORDING = [
  new RegExp(`(?<![\\d.,])\\b(?:0|no|zero|without|keine?) (?:[\\p{L}-]+ )?(?:${ERROR_TERMS})\\b`, "giu"),
  new RegExp(`\\b(?:${ERROR_TERMS})(?: [\\p{L}-]+)?\\s*[:=]\\s*(?:0|zero|none)\\b(?![.,]\\d)`, "giu"),
  /\berror[- ]free\b/gi,
];

export function reportsError(text: string): boolean {
  return ERROR_WORDING.test(HARMLESS_WORDING.reduce((current, pattern) => current.replace(pattern, ""), text));
}

function visibleText(node: AriaNode): string[] {
  if (node.role.startsWith("/")) {
    return [];
  }
  return [node.name, node.value, ...node.children.flatMap(visibleText)].filter((part) => part !== undefined);
}

export function findErrorAlerts(observation: CapturedObservation, screenId: string): FindingDraft[] {
  const tree = parseAriaSnapshot(redactReadableSnapshot(observation.ariaSnapshot));
  const drafts = findAllNodes(tree, (node) => ANNOUNCING_ROLES.has(node.role)).flatMap((node): FindingDraft[] => {
    const text = visibleText(node).join(" ").trim();
    if (!reportsError(text)) {
      return [];
    }
    return [
      {
        screenId,
        type: "OTHER",
        evidence: {},
        maskedSignature: `${ERROR_ALERT_RULE} ${maskVisibleText(text)}`,
        severity: "HIGH",
        audit: { rule: ERROR_ALERT_RULE, summary: `Error shown in ${node.role} message: ${text}`, origin: originOf(observation.url) },
      },
    ];
  });
  return [...new Map(drafts.map((draft) => [draft.maskedSignature, draft])).values()];
}
