import { z } from "zod";
import { AuthProfileNameSchema } from "./schemas/authProfileName.js";
import { RoutingPreferenceSchema, type RoutingPreference } from "./schemas/llmRouting.js";
import type { RunMode } from "./schemas/runMode.js";
import { TestPillarsSchema, type TestPillar } from "./schemas/testPillar.js";

export const HttpUrlSchema = z
  .string()
  .trim()
  .url("Enter a full URL, for example https://app.example.com.")
  .refine((value) => /^https?:\/\//i.test(value), "Only http:// and https:// URLs can be tested.");

export const GOALLESS_FEATURES_MESSAGE = "Enter a goal to test Features, or pick another pillar.";

export function pillarsForRunMode(pillars: readonly TestPillar[], mode: RunMode): TestPillar[] {
  return mode === "smoke" ? pillars.filter((pillar) => pillar !== "features") : [...pillars];
}

export const QuickLaunchInputSchema = z
  .object({
    targetUrl: HttpUrlSchema,
    goal: z.string().trim().max(2000).optional(),
    pillars: TestPillarsSchema,
    routing: RoutingPreferenceSchema.optional(),
    authProfile: AuthProfileNameSchema.optional(),
  })
  .refine((input) => Boolean(input.goal) || pillarsForRunMode(input.pillars, "smoke").length > 0, {
    message: GOALLESS_FEATURES_MESSAGE,
    path: ["pillars"],
  });

export type QuickLaunchInput = z.input<typeof QuickLaunchInputSchema>;

export interface QuickLaunchRunFields {
  pillars?: readonly TestPillar[];
  authProfile?: string;
}

export function pickQuickLaunchRunFields(input: QuickLaunchRunFields): { pillars?: TestPillar[]; authProfile?: string } {
  return {
    ...(input.pillars ? { pillars: [...input.pillars] } : {}),
    ...(input.authProfile ? { authProfile: input.authProfile } : {}),
  };
}

export interface QuickLaunchRunRequest {
  mode: RunMode;
  charter?: string;
  targetBaseUrl: string;
  pillars: TestPillar[];
  recordVideo: boolean;
  routing?: RoutingPreference;
  authProfile?: string;
}

export function buildQuickLaunchRunRequest(input: QuickLaunchInput): QuickLaunchRunRequest {
  const parsed = QuickLaunchInputSchema.parse(input);
  const useAgent = parsed.pillars.includes("features") && Boolean(parsed.goal);
  const mode = useAgent ? "agent" : "smoke";
  return {
    mode,
    ...(useAgent ? { charter: parsed.goal } : {}),
    targetBaseUrl: parsed.targetUrl,
    pillars: pillarsForRunMode(parsed.pillars, mode),
    recordVideo: parsed.pillars.includes("uiux"),
    ...(parsed.routing && parsed.routing !== "auto" ? { routing: parsed.routing } : {}),
    ...(parsed.authProfile ? { authProfile: parsed.authProfile } : {}),
  };
}
