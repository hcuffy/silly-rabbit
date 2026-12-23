import { z } from "zod";

export const RunStepSchema = z.object({
  index: z.number().int().min(0),
  url: z.string(),
  title: z.string().optional(),
  observedAt: z.date(),
  consoleErrorCount: z.number().int().min(0),
  httpErrorCount: z.number().int().min(0),
});

export type RunStep = z.infer<typeof RunStepSchema>;
