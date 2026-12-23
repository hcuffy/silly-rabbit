import { z } from "zod";
import { SafetyViolation, type ActionDescriptor } from "../safetyGuards.js";
import { AGENT_ACTION_KINDS, AgentActionKindSchema, type AgentActionKind } from "./agentAction.js";

export const MAX_ALLOWED_ACTION_TARGETS = 100;
const MAX_TARGET_ROLE_CHARACTERS = 40;
const MAX_TARGET_NAME_CHARACTERS = 200;
const NAME_WILDCARD = "*";

export const AllowedActionTargetSchema = z
  .strictObject({
    role: z.string().min(1).max(MAX_TARGET_ROLE_CHARACTERS).optional(),
    name: z.string().min(1).max(MAX_TARGET_NAME_CHARACTERS).optional(),
  })
  .refine((target) => target.role !== undefined || target.name !== undefined, { error: "a target needs a role, a name, or both" });

export const AllowedActionsSchema = z
  .strictObject({
    kinds: z.array(AgentActionKindSchema).min(1).max(AGENT_ACTION_KINDS.length).optional(),
    targets: z.array(AllowedActionTargetSchema).min(1).max(MAX_ALLOWED_ACTION_TARGETS).optional(),
  })
  .refine((allowed) => allowed.kinds !== undefined || allowed.targets !== undefined, { error: "allowedActions needs kinds, targets, or both" });

export type AllowedActionTarget = z.infer<typeof AllowedActionTargetSchema>;
export type AllowedActions = z.infer<typeof AllowedActionsSchema>;

function normalizeLabel(text: string): string {
  return text.normalize("NFC").replaceAll(/\s+/g, " ").trim().toLowerCase();
}

function escapeRegExpCharacters(text: string): string {
  return text.replaceAll(/[.+?^${}()|[\]\\]/g, String.raw`\$&`);
}

function matchesNamePattern(name: string, pattern: string): boolean {
  const source = normalizeLabel(pattern).split(NAME_WILDCARD).map(escapeRegExpCharacters).join(".*");
  return new RegExp(`^${source}$`, "u").test(normalizeLabel(name));
}

function matchesTarget(target: AllowedActionTarget, descriptor: ActionDescriptor): boolean {
  const roleMatches = target.role === undefined || target.role.toLowerCase() === descriptor.role.toLowerCase();
  const nameMatches = target.name === undefined || matchesNamePattern(descriptor.accessibleName, target.name);
  return roleMatches && nameMatches;
}

export function isActionKindAllowed(allowed: AllowedActions | undefined, kind: AgentActionKind): boolean {
  return allowed?.kinds === undefined || allowed.kinds.includes(kind);
}

export function isActionTargetAllowed(allowed: AllowedActions | undefined, descriptor: ActionDescriptor): boolean {
  return allowed?.targets === undefined || allowed.targets.some((target) => matchesTarget(target, descriptor));
}

export function assertScenarioAllowsTarget(allowed: AllowedActions | undefined, descriptor: ActionDescriptor): void {
  if (!isActionTargetAllowed(allowed, descriptor)) {
    throw new SafetyViolation(
      "SCENARIO_ALLOWLIST",
      `target "${descriptor.accessibleName}" (role: ${descriptor.role}) is outside this scenario's allowed targets`,
    );
  }
}

export function describeAllowedActionsMisuse(mode: string, allowed: AllowedActions | undefined): string | undefined {
  if (allowed === undefined || mode === "agent") {
    return undefined;
  }
  return `allowedActions only applies to mode agent; mode ${mode} runs fixed scripted steps, so the allowlist would never be enforced`;
}

function describeTarget(target: AllowedActionTarget): string {
  const role = target.role === undefined ? "any role" : `role ${target.role}`;
  return target.name === undefined ? role : `${role} named "${target.name}"`;
}

export function describeAllowedActions(allowed: AllowedActions | undefined): string[] {
  if (allowed === undefined) {
    return [];
  }
  const kinds = allowed.kinds === undefined ? [] : [`Only these action kinds are permitted: ${allowed.kinds.join(", ")}.`];
  const targets =
    allowed.targets === undefined
      ? []
      : [`Only these targets may be acted on (anything else is blocked): ${allowed.targets.map(describeTarget).join("; ")}.`];
  return [...kinds, ...targets];
}
