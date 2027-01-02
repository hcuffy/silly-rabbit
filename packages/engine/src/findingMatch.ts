import { createHash } from "node:crypto";
import type { Finding } from "@silly-rabbit/shared";
import { computeDedupKey } from "./dedup.js";
import { ignoreText } from "./ignoredText.js";
import type { FindingDraft } from "./types.js";

export interface FindingMatch {
  dedupKey: string;
  existing?: Finding;
}

export interface FindingMatchInput {
  draft: FindingDraft;
  findingByDedupKey: ReadonlyMap<string, Finding>;
  ignoredTextPatterns: readonly RegExp[];
}

export function matchExistingFinding({ draft, findingByDedupKey, ignoredTextPatterns }: FindingMatchInput): FindingMatch {
  const regionKey = computeDedupKey(draft);
  if (draft.type !== "STATE_DIVERGENCE") {
    return { dedupKey: regionKey, existing: findingByDedupKey.get(regionKey) };
  }
  const readText = (evidence: Finding["evidence"]) => ignoreText(evidence.ariaSnapshot, ignoredTextPatterns);
  const text = readText(draft.evidence);
  const family = [...findingByDedupKey.values()].filter(({ dedupKey }) => dedupKey === regionKey || dedupKey.startsWith(`${regionKey}:`));
  const variantKey = `${regionKey}:${createHash("sha256")
    .update(text ?? "")
    .digest("hex")}`;
  const existing =
    family.find((finding) => readText(finding.evidence) === text) ??
    findingByDedupKey.get(variantKey) ??
    family.find((finding) => finding.status === "DISMISSED");
  const newKey = family.length === 0 ? regionKey : variantKey;
  return { dedupKey: existing?.dedupKey ?? newKey, existing };
}
