import { createHash } from "node:crypto";
import type { EndStateVerification, HttpErrorSignal, StateTransition } from "@silly-rabbit/engine";
import type { AgentEndStateExpectation } from "@silly-rabbit/shared";
import { ariaShowsExactText } from "./ariaText.js";
import { urlContainsSegments } from "./urlSegments.js";

export interface PageState {
  url: string;
  ariaDigest: string;
}

export interface CapturedSignals {
  consoleErrors: string[];
  httpErrors: HttpErrorSignal[];
}

export function digestAria(ariaText: string): string {
  return createHash("sha256").update(ariaText).digest("hex");
}

export interface TransitionEvidence {
  signals: CapturedSignals;
  blank: boolean;
}

export function compareStates(before: PageState, after: PageState, evidence: TransitionEvidence): StateTransition {
  const { signals, blank } = evidence;
  return {
    urlBefore: before.url,
    urlAfter: after.url,
    urlChanged: before.url !== after.url,
    ariaChanged: before.ariaDigest !== after.ariaDigest,
    newConsoleErrors: signals.consoleErrors,
    newHttpErrors: signals.httpErrors,
    blank,
  };
}

export interface EndStateEvidence {
  url: string;
  ariaText: string;
  blank: boolean;
  signals: CapturedSignals;
}

export function evaluateEndState(expectation: AgentEndStateExpectation | undefined, evidence: EndStateEvidence): EndStateVerification {
  const notes: string[] = [];
  if (!expectation || (expectation.urlContains === undefined && expectation.textVisible === undefined)) {
    notes.push("no checkable end state was locked before the first action, so the goal claim could not be verified");
    return { verified: false, notes };
  }
  if (expectation.urlContains !== undefined && !urlContainsSegments(evidence.url, expectation.urlContains)) {
    notes.push(`expected the url to contain "${expectation.urlContains}" but it is ${evidence.url}`);
  }
  if (expectation.textVisible !== undefined && !ariaShowsExactText(evidence.ariaText, expectation.textVisible)) {
    notes.push(`expected the text "${expectation.textVisible}" to be visible but it is not in the page`);
  }
  if (evidence.blank) {
    notes.push("the page is blank");
  }
  if (evidence.signals.consoleErrors.length > 0) {
    notes.push(`${evidence.signals.consoleErrors.length} console/page error(s) were observed`);
  }
  if (evidence.signals.httpErrors.length > 0) {
    notes.push(`${evidence.signals.httpErrors.length} HTTP response(s) with status >= 400 were observed`);
  }
  return { verified: notes.length === 0, notes };
}
