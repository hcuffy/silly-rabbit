import {
  buildQuickLaunchRunRequest,
  GOALLESS_FEATURES_MESSAGE,
  isScriptedCharterSupported,
  pillarsForRunMode,
  QuickLaunchInputSchema,
  UNSUPPORTED_SCRIPTED_CHARTER_MESSAGE,
} from "@silly-rabbit/shared";
import { CreateExplorerRunInputSchema, CreateRunInputSchema, type CreateExplorerRunInput, type CreateRunInput } from "./apiClient.js";
import { resolveRecordVideo, resolveRunMode, type LaunchDraft } from "./launchDraft.js";
import type { RequiredFieldSpec } from "./requiredFieldValidation.js";

export const LAUNCH_FIELD_IDS = {
  targetUrl: "quickLaunchUrl",
  goal: "quickLaunchGoal",
  featureId: "quickLaunchFeatureId",
  sectionDescription: "quickLaunchSectionDescription",
} as const;

export type LaunchFieldKey = keyof typeof LAUNCH_FIELD_IDS;

export type BuiltRequest<Input> = { input: Input } | { error: string };

export function listRequiredFields(draft: LaunchDraft): RequiredFieldSpec[] {
  const isExplorer = draft.mode === "explorer";
  const keys: LaunchFieldKey[] = [];
  if (isExplorer || !draft.profileId) {
    keys.push("targetUrl");
  }
  if (draft.mode === "charter" || draft.mode === "agent") {
    keys.push("goal");
  }
  if (isExplorer) {
    keys.push("featureId", "sectionDescription");
  }
  return keys.map((key) => ({ key, id: LAUNCH_FIELD_IDS[key], value: draft[key] }));
}

function firstIssue(issues: readonly { message: string }[]): { error: string } {
  return { error: issues[0]?.message ?? "Invalid input." };
}

export function buildExplorerRequest(draft: LaunchDraft): BuiltRequest<CreateExplorerRunInput> {
  const parsed = CreateExplorerRunInputSchema.safeParse({
    featureId: draft.featureId,
    sectionDescription: draft.sectionDescription,
    targetBaseUrl: draft.targetUrl,
    cycleId: draft.cycleId || undefined,
  });
  return parsed.success ? { input: parsed.data } : firstIssue(parsed.error.issues);
}

function buildAutomaticRequest(draft: LaunchDraft): BuiltRequest<CreateRunInput> {
  const parsed = QuickLaunchInputSchema.safeParse({
    targetUrl: draft.targetUrl,
    goal: (draft.pillars.includes("features") && draft.goal) || undefined,
    pillars: draft.pillars,
    routing: draft.routing,
    authProfile: draft.authProfile || undefined,
  });
  if (!parsed.success) {
    return firstIssue(parsed.error.issues);
  }
  return {
    input: {
      ...buildQuickLaunchRunRequest(parsed.data),
      recordVideo: resolveRecordVideo(draft),
      ...(draft.profileId ? { profileId: draft.profileId } : {}),
      ...(draft.cycleId ? { cycleId: draft.cycleId } : {}),
    },
  };
}

export function buildRunRequest(draft: LaunchDraft): BuiltRequest<CreateRunInput> {
  if (draft.mode === "auto" && (draft.targetUrl.trim() || !draft.profileId)) {
    return buildAutomaticRequest(draft);
  }
  const mode = resolveRunMode(draft);
  if (mode === "charter" && !isScriptedCharterSupported(draft.goal)) {
    return { error: UNSUPPORTED_SCRIPTED_CHARTER_MESSAGE };
  }
  if (draft.pillars.length === 0) {
    return { error: "Pick at least one pillar." };
  }
  const pillars = pillarsForRunMode(draft.pillars, mode);
  if (pillars.length === 0) {
    return { error: GOALLESS_FEATURES_MESSAGE };
  }
  const parsed = CreateRunInputSchema.safeParse({
    mode,
    charter: mode === "smoke" ? undefined : draft.goal,
    targetBaseUrl: draft.targetUrl.trim() || undefined,
    profileId: draft.profileId || undefined,
    pillars,
    recordVideo: resolveRecordVideo(draft),
    cycleId: draft.cycleId || undefined,
    routing: draft.routing === "auto" ? undefined : draft.routing,
    authProfile: draft.authProfile || undefined,
  });
  return parsed.success ? { input: parsed.data } : firstIssue(parsed.error.issues);
}
