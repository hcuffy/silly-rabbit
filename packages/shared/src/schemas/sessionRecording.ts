import { z } from "zod";

export const REDACTED_PASSWORD_VALUE = "[REDACTED]";

export const SENSITIVE_FIELD_PATTERN = /passw(?:or)?d|passwor[dt]|kennwort|passcode|pass[-_ ]?phrase|\bpwd\b/i;

export const PageOutcomeSchema = z.object({
  headings: z.array(z.string()),
  texts: z.array(z.string()),
  hasAlert: z.boolean(),
  frameSelectors: z.array(z.string()).optional(),
});

export const SessionRecordingStepSchema = z.object({
  action: z.enum(["click", "fill", "check", "select", "navigate", "press", "upload"]),
  selectorStrategy: z.enum(["role", "css"]),
  role: z.string().optional(),
  accessibleName: z.string().optional(),
  cssSelector: z.string().optional(),
  value: z.string().optional(),
  values: z.array(z.string()).optional(),
  pageIndex: z.number().int().positive().optional(),
  frameSelectors: z.array(z.string()).optional(),
  mimeTypes: z.array(z.string()).optional(),
  direct: z.boolean().optional(),
  outcome: PageOutcomeSchema.optional(),
  timestampOffsetMs: z.number(),
});

export const NetworkCaptureSchema = z.object({
  url: z.string(),
  method: z.string(),
  status: z.number(),
  bodyPath: z.string(),
  timestampOffsetMs: z.number(),
});

export const SessionRecordingSchema = z.object({
  sessionId: z.string().uuid(),
  targetBaseUrl: z.string(),
  recordedAt: z.date(),
  steps: z.array(SessionRecordingStepSchema),
  networkCaptures: z.array(NetworkCaptureSchema).optional(),
});

export type PageOutcome = z.infer<typeof PageOutcomeSchema>;
export type SessionRecordingStep = z.infer<typeof SessionRecordingStepSchema>;
export type NetworkCapture = z.infer<typeof NetworkCaptureSchema>;
export type SessionRecording = z.infer<typeof SessionRecordingSchema>;
