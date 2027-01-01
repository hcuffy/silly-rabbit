import type { Baseline } from "@silly-rabbit/shared";
import { deriveFingerprint } from "./fingerprint.js";
import { originOf } from "./audit/urlRedaction.js";
import type { CapturedObservation, FindingDraft } from "./types.js";

export const RENDER_STALL_RULE = "render-stalled";

export function isFullyRendered(observation: CapturedObservation): boolean {
  return !observation.isBlank && !observation.renderPending;
}

export function needsConfirmation(observation: CapturedObservation, baseline: Baseline | undefined): boolean {
  if (observation.loadFailed || baseline === undefined) {
    return false;
  }
  return observation.renderPending === true || baseline.fingerprint !== deriveFingerprint(observation.ariaSnapshot).fingerprint;
}

export function buildRenderStallDraft(observation: CapturedObservation, screenId: string): FindingDraft {
  return {
    screenId,
    type: "OTHER",
    evidence: {},
    maskedSignature: RENDER_STALL_RULE,
    severity: "MEDIUM",
    audit: {
      rule: RENDER_STALL_RULE,
      summary: "Page never finished rendering, so it could not be compared with its baseline",
      origin: originOf(observation.url),
    },
  };
}

export function findStalledScreenIds(screens: readonly { screenId: string; observation: CapturedObservation }[]): Set<string> {
  const usable = screens.filter(({ observation }) => !observation.loadFailed);
  const rendered = new Set(usable.filter(({ observation }) => isFullyRendered(observation)).map(({ screenId }) => screenId));
  return new Set(
    usable.filter(({ screenId, observation }) => observation.renderPending && !observation.isBlank && !rendered.has(screenId)).map((s) => s.screenId),
  );
}
