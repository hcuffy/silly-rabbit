import type { Learning, ResearchInventory, TestRun } from "@silly-rabbit/shared";
import { randomUUID } from "node:crypto";

function makeResearch(overrides: Partial<ResearchInventory> = {}): ResearchInventory {
  return {
    featureId: "locations",
    sectionUrl: "https://dev.rabbit.example/fleet/locations",
    sectionHeading: "Locations",
    detectedLanguage: "en",
    elements: [{ kind: "input", accessibleName: "Search", role: "textbox" }],
    entityFields: ["Name"],
    ariaSnapshotMasked: "- table",
    capturedAt: new Date(),
    ...overrides,
  };
}

export function makeTestRun(overrides: Partial<TestRun> = {}): TestRun {
  return {
    id: randomUUID(),
    featureId: "locations",
    runId: "run-1",
    research: makeResearch(),
    testPlan: [],
    checkOutcomes: [],
    findingIds: [],
    startedAt: new Date(),
    finishedAt: new Date(),
    status: "COMPLETED",
    ...overrides,
  };
}

export function makeLearning(overrides: Partial<Learning> = {}): Learning {
  const now = new Date();
  return {
    id: randomUUID(),
    featureId: "locations",
    learningType: "confirmed_issue",
    description: "the name field silently accepts an empty value",
    source: "run_verdict",
    firstSeenRunId: "run-1",
    lastConfirmedRunId: "run-1",
    status: "active",
    dedupKey: "dedup-1",
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}
