import { findAllNodes, parseAriaSnapshot, type AriaNode } from "./ariaTree.js";
import { originOf } from "./audit/urlRedaction.js";
import { redactReadableSnapshot } from "./redactReadableSnapshot.js";
import { maskVisibleText } from "./textSnapshot.js";
import type { CapturedObservation, FindingDraft } from "./types.js";

export const ERROR_ALERT_RULE = "error-alert";

const ANNOUNCING_ROLES = new Set(["alert", "status"]);
const NO_ERRORS_WORDING = /\b(?:no|0|zero|without|keine?) (?:errors?|failures?|fehler)\b/gi;
const ERROR_WORDING = new RegExp(
  "\\b(?:errors?|fail(?:s|ed|ure)?|declined|denied|rejected|unable|unsuccessful|could not|couldn['’]t|cannot|can['’]t|went wrong|" +
    "not (?:saved|sent|found|available)|unavailable|expired|invalid|forbidden|unauthori[sz]ed|timed out|lost|fehler|abgelehnt)\\b|" +
    "fehlgeschlagen|nicht möglich",
  "i",
);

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
    if (!ERROR_WORDING.test(text.replace(NO_ERRORS_WORDING, ""))) {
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
