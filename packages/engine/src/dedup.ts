import { createHash } from "node:crypto";
import type { Finding } from "@silly-rabbit/shared";
import type { FindingDraft } from "./types.js";

export function isAuditFindingType(type: Finding["type"]): boolean {
  return type === "SECURITY" || type === "PERFORMANCE" || type === "ACCESSIBILITY";
}

export function computeDedupKey(draft: FindingDraft): string {
  const scope = isAuditFindingType(draft.type) ? "" : draft.screenId;
  return createHash("sha256").update(`${scope}:${draft.type}:${draft.maskedSignature}`).digest("hex");
}
