import { z } from "zod";

export const REDACTED_PASSWORD_VALUE = "[REDACTED]";

export const SENSITIVE_FIELD_PATTERN = /passw(?:or)?d|passwor[dt]|kennwort|passcode|pass[-_ ]?phrase|\bpwd\b/i;

const CARD_CANDIDATE_PATTERN = /(?<!\d)\d(?:[ -]?\d){12,18}(?!\d)/g;
const SECRET_TOKEN_PATTERN = new RegExp(
  `\\b(?:${[
    "sk-[A-Za-z0-9_-]{16,}",
    "[sr]k_(?:live|test)_[A-Za-z0-9]{16,}",
    "AKIA[0-9A-Z]{16}",
    "gh[pousr]_[A-Za-z0-9]{20,}",
    "github_pat_[A-Za-z0-9_]{20,}",
    "xai-[A-Za-z0-9_-]{16,}",
    "Bearer\\s+[A-Za-z0-9._~+/=-]{16,}",
  ].join("|")})`,
  "g",
);

function passesLuhnCheck(candidate: string): boolean {
  const digits = [...candidate.replaceAll(/\D/g, "")].reverse().map(Number);
  const total = digits.reduce((sum, digit, index) => {
    const weighted = index % 2 === 1 ? digit * 2 : digit;
    return sum + (weighted > 9 ? weighted - 9 : weighted);
  }, 0);
  return total % 10 === 0;
}

function redactTokens(text: string): string {
  return text.replaceAll(SECRET_TOKEN_PATTERN, REDACTED_PASSWORD_VALUE);
}

export function redactSecrets(text: string): string {
  return redactTokens(text).replaceAll(CARD_CANDIDATE_PATTERN, (candidate) => (passesLuhnCheck(candidate) ? REDACTED_PASSWORD_VALUE : candidate));
}

const RedactedStringSchema = z.string().transform(redactSecrets);

export const PageOutcomeSchema = z.object({
  headings: z.array(RedactedStringSchema),
  texts: z.array(RedactedStringSchema),
  hasAlert: z.boolean(),
  frameSelectors: z.array(z.string()).optional(),
});

export const SessionRecordingStepSchema = z
  .object({
    action: z.enum(["click", "fill", "check", "select", "navigate", "press", "upload"]),
    selectorStrategy: z.enum(["role", "css"]),
    role: z.string().optional(),
    accessibleName: RedactedStringSchema.optional(),
    cssSelector: z.string().optional(),
    value: z.string().optional(),
    values: z.array(RedactedStringSchema).optional(),
    matchIndex: z.number().int().min(0).optional(),
    matchCount: z.number().int().min(2).optional(),
    testId: z.string().optional(),
    containerLabel: RedactedStringSchema.optional(),
    pageIndex: z.number().int().positive().optional(),
    frameSelectors: z.array(z.string()).optional(),
    mimeTypes: z.array(z.string()).optional(),
    direct: z.boolean().optional(),
    outcome: PageOutcomeSchema.optional(),
    timestampOffsetMs: z.number(),
  })
  .overwrite((step) => {
    if (step.value === undefined) {
      return step;
    }
    const redact = step.action === "navigate" ? redactTokens : redactSecrets;
    return { ...step, value: redact(step.value) };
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
