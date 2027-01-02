import type { Baseline } from "@silly-rabbit/shared";
import { compareWithBaseline } from "./baselineComparison.js";
import { deriveFingerprint } from "./fingerprint.js";
import { deriveScreenId } from "./screenId.js";
import { originOf } from "./audit/urlRedaction.js";
import type { CapturedObservation, FindingDraft } from "./types.js";

export const RENDER_STALL_RULE = "render-stalled";

export function isFullyRendered(observation: CapturedObservation): boolean {
  return !observation.isBlank && !observation.renderPending;
}

function withoutFragment(url: string): string {
  return url.split("#", 1).join("");
}

export function isLearnableAsBaseline(observation: CapturedObservation): boolean {
  const { url, loadFailed, httpErrors = [] } = observation;
  const isErrorShell = httpErrors.some(
    (error) => withoutFragment(error.url) === withoutFragment(url) || (error.status >= 500 && originOf(error.url) === originOf(url)),
  );
  return isFullyRendered(observation) && !loadFailed && !isErrorShell;
}

function isUnexpectedState(observation: CapturedObservation, pageBaseline: Baseline | undefined): boolean {
  if (pageBaseline === undefined) {
    return false;
  }
  const { screenId, pageId } = deriveScreenId(observation);
  return screenId !== pageId;
}

export function needsConfirmation(observation: CapturedObservation, baseline: Baseline | undefined, pageBaseline?: Baseline): boolean {
  if (observation.loadFailed) {
    return false;
  }
  if (baseline === undefined) {
    return isUnexpectedState(observation, pageBaseline);
  }
  if (observation.renderPending === true) {
    return true;
  }
  const current = { ...deriveFingerprint(observation.ariaSnapshot), entityKey: deriveScreenId(observation).entityKey };
  return compareWithBaseline({ screenId: baseline.screenId, current, baseline }).draft !== undefined;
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
