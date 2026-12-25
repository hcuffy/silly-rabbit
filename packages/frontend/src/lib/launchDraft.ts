import { DEFAULT_TEST_PILLARS, type RoutingPreference, type RunMode, type TestPillar } from "@silly-rabbit/shared";

export type LaunchMode = "auto" | RunMode | "explorer";

export interface LaunchDraft {
  targetUrl: string;
  mode: LaunchMode;
  goal: string;
  pillars: TestPillar[];
  routing: RoutingPreference;
  authProfile: string;
  profileId: string;
  recordVideo: boolean | undefined;
  cycleId: string;
  featureId: string;
  sectionDescription: string;
}

export function createLaunchDraft(cycleId: string): LaunchDraft {
  return {
    targetUrl: "",
    mode: "auto",
    goal: "",
    pillars: [...DEFAULT_TEST_PILLARS],
    routing: "auto",
    authProfile: "",
    profileId: "",
    recordVideo: undefined,
    cycleId,
    featureId: "",
    sectionDescription: "",
  };
}

export function resolveRunMode(draft: LaunchDraft): RunMode {
  if (draft.mode !== "auto" && draft.mode !== "explorer") {
    return draft.mode;
  }
  return draft.pillars.includes("features") && draft.goal.trim() ? "agent" : "smoke";
}

export function resolveRecordVideo(draft: LaunchDraft): boolean {
  return draft.recordVideo ?? draft.pillars.includes("uiux");
}
