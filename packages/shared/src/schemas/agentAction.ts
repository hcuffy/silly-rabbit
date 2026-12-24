import { z } from "zod";

export const MAX_ACTIONS_PER_TURN = 5;
export const MAX_ACTION_TARGET_NTH = 20;
export const MAX_ACTION_TEXT_CHARACTERS = 500;

export const AGENT_ACTION_KINDS = ["click", "fill", "select", "press", "navigate", "wait", "click_at"] as const;

export const AgentActionKindSchema = z.enum(AGENT_ACTION_KINDS);
export type AgentActionKind = z.infer<typeof AgentActionKindSchema>;

export const AGENT_LOCATOR_STRATEGIES = ["role", "label", "placeholder", "text"] as const;

const AgentTargetSchema = z.strictObject({
  by: z.enum(AGENT_LOCATOR_STRATEGIES),
  value: z.string().min(1).max(MAX_ACTION_TEXT_CHARACTERS),
  role: z.string().min(1).max(40).optional(),
  nth: z.number().int().min(0).max(MAX_ACTION_TARGET_NTH).optional(),
});

const ClickActionSchema = z.strictObject({ kind: z.literal("click"), target: AgentTargetSchema });
const FillActionSchema = z.strictObject({
  kind: z.literal("fill"),
  target: AgentTargetSchema,
  text: z.string().max(MAX_ACTION_TEXT_CHARACTERS),
});
const SelectActionSchema = z.strictObject({
  kind: z.literal("select"),
  target: AgentTargetSchema,
  option: z.string().min(1).max(MAX_ACTION_TEXT_CHARACTERS),
});
const PressActionSchema = z.strictObject({ kind: z.literal("press"), key: z.string().min(1).max(40) });
const NavigateActionSchema = z.strictObject({ kind: z.literal("navigate"), path: z.string().regex(/^\/(?!\/)[^\s]*$/) });
const WaitActionSchema = z.strictObject({ kind: z.literal("wait"), milliseconds: z.number().int().min(50).max(5000) });
const ClickAtActionSchema = z.strictObject({
  kind: z.literal("click_at"),
  x: z.number().int().min(0).max(10_000),
  y: z.number().int().min(0).max(10_000),
});

export const AgentActionSchema = z.discriminatedUnion("kind", [
  ClickActionSchema,
  FillActionSchema,
  SelectActionSchema,
  PressActionSchema,
  NavigateActionSchema,
  WaitActionSchema,
  ClickAtActionSchema,
]);

export const AgentEndStateExpectationSchema = z.strictObject({
  urlContains: z.string().min(1).max(200).optional(),
  textVisible: z.string().min(1).max(200).optional(),
});

export const AgentTurnSchema = z.strictObject({
  reasoning: z.string().max(1000),
  actions: z.array(AgentActionSchema).min(1).max(MAX_ACTIONS_PER_TURN).optional(),
  needsVision: z.boolean().optional(),
  goalReached: z.boolean().optional(),
  expectedEndState: AgentEndStateExpectationSchema.optional(),
});

export type AgentAction = z.infer<typeof AgentActionSchema>;
export type AgentTarget = z.infer<typeof AgentTargetSchema>;
export type AgentTurn = z.infer<typeof AgentTurnSchema>;
export type AgentEndStateExpectation = z.infer<typeof AgentEndStateExpectationSchema>;

export const AGENT_STOP_REASONS = ["goal_reported", "turn_cap", "budget_exhausted", "stuck", "no_actions", "safety_check_aborted"] as const;
export const AgentStopReasonSchema = z.enum(AGENT_STOP_REASONS);
export type AgentStopReason = z.infer<typeof AgentStopReasonSchema>;

export const AgentRunSummarySchema = z.object({
  turnsUsed: z.number().int().min(0),
  actionsExecuted: z.number().int().min(0),
  stopReason: AgentStopReasonSchema,
  goalClaimed: z.boolean(),
  endStateVerified: z.boolean(),
  verificationNotes: z.array(z.string()),
  actionsBlockedByScenario: z.number().int().min(0).default(0),
  safetyChecksRaised: z.number().int().min(0).default(0),
});

export type AgentRunSummary = z.infer<typeof AgentRunSummarySchema>;
