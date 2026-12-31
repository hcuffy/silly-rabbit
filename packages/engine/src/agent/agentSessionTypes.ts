import type { AgentActionKind, AgentEndStateExpectation, AgentAction, SafetyGuardName } from "@silly-rabbit/shared";
import type { CapturedObservation, HttpErrorSignal } from "../types.js";

export interface AriaObservation {
  text: string;
  truncated: boolean;
  estimatedTokens: number;
  ambiguous: boolean;
}

export interface AgentObservation {
  url: string;
  title?: string;
  aria: AriaObservation;
  screenshotBase64?: string;
  notice?: string;
}

export type ActionStatus = "ok" | "failed" | "blocked" | "skipped";

export interface ActionOutcome {
  index: number;
  kind: AgentActionKind;
  description: string;
  status: ActionStatus;
  detail?: string;
  guard?: SafetyGuardName;
}

export interface StateTransition {
  urlBefore: string;
  urlAfter: string;
  urlChanged: boolean;
  ariaChanged: boolean;
  newConsoleErrors: string[];
  newHttpErrors: HttpErrorSignal[];
  blank: boolean;
}

export interface BatchResult {
  outcomes: ActionOutcome[];
  transition: StateTransition;
  stoppedEarly: boolean;
}

export interface EndStateVerification {
  verified: boolean;
  notes: string[];
}

export interface AgentPageSession {
  observe(options: { includeScreenshot: boolean }): Promise<AgentObservation>;
  executeBatch(actions: readonly AgentAction[]): Promise<BatchResult>;
  recordObservation(): Promise<CapturedObservation>;
  verifyEndState(expectation: AgentEndStateExpectation | undefined): Promise<EndStateVerification>;
}
