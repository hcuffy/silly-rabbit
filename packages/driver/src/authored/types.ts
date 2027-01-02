import type { ActionStep, RabbitModule, RabbitTest } from "@silly-rabbit/format";

export type StepKind = "navigate" | "click" | "type" | "select" | "hover" | "press" | "wait" | "assert";

export type StepStatus = "passed" | "failed" | "skipped";

export type StepSection = "url" | "before" | "steps";

export type LocatorStrategy = "role" | "label" | "placeholder" | "text";

export interface ResolvedLocator {
  strategy: LocatorStrategy;
  role?: string;
  name?: string;
  exact: boolean;
  visibleOnly: boolean;
}

export interface StepOrigin {
  section: StepSection;
  modules: string[];
}

export interface PlannedStep {
  action: ActionStep;
  template?: ActionStep;
  origin: StepOrigin;
}

export interface ExecutedTestStep extends PlannedStep {
  index: number;
  kind: StepKind;
  status: StepStatus;
  locator?: ResolvedLocator;
  url?: string;
  error?: string;
  durationMs: number;
}

export interface ExecutedTest {
  name: string;
  file: string;
  status: "passed" | "failed";
  startUrl: string;
  baseUrl?: string;
  nameTemplate?: string;
  urlTemplate?: string;
  steps: ExecutedTestStep[];
  error?: string;
}

export interface AiAssertionRequest {
  assertion: string;
  url: string;
  ariaSnapshot: string;
}

export interface AiAssertionVerdict {
  passed: boolean;
  reason: string;
}

export type AiAssertionVerifier = (request: AiAssertionRequest) => Promise<AiAssertionVerdict>;

export interface LoadedTest {
  file: string;
  test: RabbitTest;
  template?: RabbitTest;
}

export interface LoadedModule {
  file: string;
  module: RabbitModule;
  template?: RabbitModule;
}

export interface TestSuite {
  tests: LoadedTest[];
  modules: Map<string, LoadedModule>;
  secrets: Map<string, string>;
}
