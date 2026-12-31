export const MUTATIONS = ["none", "reordered-data", "renamed-button", "moved-button", "removed-target"] as const;

export type Mutation = (typeof MUTATIONS)[number];

export const SCREENS = ["login", "products", "cart", "checkout", "confirmation"] as const;

export type Screen = (typeof SCREENS)[number];

export interface JourneyResult {
  stoppedAt?: string;
  fingerprints: Partial<Record<Screen, string>>;
}

export interface ScenarioExpectation {
  stoppedAt?: string;
  changedScreens: readonly Screen[];
}

export interface ScenarioResult {
  mutation: Mutation;
  journey: "completed" | "stopped";
  stoppedAt?: string;
  changedScreens: Screen[];
  asExpected: boolean;
}

export interface EvaluationReport {
  schemaVersion: 1;
  passed: boolean;
  scenarios: ScenarioResult[];
}
