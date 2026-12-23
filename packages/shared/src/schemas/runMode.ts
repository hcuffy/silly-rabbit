import { z } from "zod";

export const RUN_MODES = ["smoke", "charter", "agent"] as const;

export const RunModeSchema = z.enum(RUN_MODES);

export type RunMode = z.infer<typeof RunModeSchema>;

export const DEFAULT_RUN_MODE: RunMode = "charter";
