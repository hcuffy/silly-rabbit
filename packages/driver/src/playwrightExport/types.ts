import { SessionRecordingStepSchema } from "@silly-rabbit/shared";
import { z } from "zod";

export const ExportableSessionSchema = z.object({
  targetBaseUrl: z.string(),
  steps: z.array(
    SessionRecordingStepSchema.extend({
      action: z.enum(["click", "fill", "check", "select", "navigate", "press", "upload"]),
      pageIndex: z.number().int().positive().optional(),
      nth: z.number().int().min(0).optional(),
      matchIndex: z.number().int().min(0).optional(),
      testId: z.string().optional(),
      containerLabel: z.string().optional(),
    }),
  ),
});

export type ExportableSession = z.infer<typeof ExportableSessionSchema>;

export type ExportableSessionStep = ExportableSession["steps"][number];

export interface SpecSource {
  title: string;
  baseOrigin: string;
  fixtures: string[];
  body: string[];
  use?: string;
  declarations?: string[];
}
