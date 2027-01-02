import { z } from "zod";

export const MAX_WAIT_MILLISECONDS = 10_000;
export const RESERVED_STEP_KEYS = ["act", "if", "while"] as const;

export const NonEmptyText = z.string().min(1);

const RoleAndName = z.strictObject({ role: NonEmptyText, name: NonEmptyText });
const TextOrRoleAndName = z.union([NonEmptyText, RoleAndName], { error: "expected text, or { role, name }" });

export const ELEMENT_STATES = ["checked", "unchecked", "disabled", "enabled"] as const;
export const AXE_IMPACTS = ["minor", "moderate", "serious", "critical"] as const;

const ValueExpectation = z.strictObject({ target: NonEmptyText, equals: z.string() });
const StateExpectation = z.strictObject({ target: NonEmptyText, is: z.enum(ELEMENT_STATES) });
const AxeExpectation = z.strictObject({ minImpact: z.enum(AXE_IMPACTS).optional(), disableRules: z.array(NonEmptyText).optional() });

export const ASSERT_KINDS = {
  visible: z.strictObject({ visible: TextOrRoleAndName }),
  notVisible: z.strictObject({ notVisible: TextOrRoleAndName }),
  url: z.strictObject({ url: NonEmptyText }),
  count: z.strictObject({ count: z.strictObject({ role: NonEmptyText, name: NonEmptyText, n: z.number().int().min(0) }) }),
  ai: z.strictObject({ ai: NonEmptyText }),
  value: z.strictObject({ value: ValueExpectation }),
  containsText: z.strictObject({ containsText: NonEmptyText }),
  state: z.strictObject({ state: StateExpectation }),
  axe: z.strictObject({ axe: AxeExpectation }),
};

export const AssertSchema = z.union([
  ASSERT_KINDS.visible,
  ASSERT_KINDS.notVisible,
  ASSERT_KINDS.url,
  ASSERT_KINDS.count,
  ASSERT_KINDS.ai,
  ASSERT_KINDS.value,
  ASSERT_KINDS.containsText,
  ASSERT_KINDS.state,
  ASSERT_KINDS.axe,
]);

const TargetScopeSchema = z
  .strictObject({ role: NonEmptyText.optional(), name: NonEmptyText.optional(), text: NonEmptyText.optional(), selector: NonEmptyText.optional() })
  .refine((scope) => (scope.role === undefined) !== (scope.selector === undefined), { error: "within needs exactly one of role or selector" })
  .refine((scope) => scope.name === undefined || scope.role !== undefined, { error: "within.name needs within.role" });

const Scoping = { within: TargetScopeSchema.optional(), frame: NonEmptyText.optional() };
const Targeting = { nth: z.number().int().min(0).optional(), ...Scoping };
const Opting = { allowDestructive: z.boolean().optional() };

const NavigateStep = z.strictObject({ navigate: NonEmptyText });
const ClickStep = z.strictObject({ click: NonEmptyText, ...Targeting, ...Opting });
const HoverStep = z.strictObject({ hover: NonEmptyText, ...Targeting });
const TypeStep = z.strictObject({ type: z.strictObject({ target: NonEmptyText, value: z.string() }), ...Targeting });
const SelectStep = z.strictObject({ select: z.strictObject({ target: NonEmptyText, option: NonEmptyText }), ...Targeting });
const PressStep = z
  .strictObject({
    press: z.union([NonEmptyText, z.strictObject({ key: NonEmptyText, target: NonEmptyText.optional() })], {
      error: "expected a key name, or { key, target }",
    }),
    ...Targeting,
    ...Opting,
  })
  .refine(
    (step) =>
      (typeof step.press !== "string" && step.press.target !== undefined) ||
      [step.nth, step.within, step.frame].every((modifier) => modifier === undefined),
    { error: "nth, within and frame need a press target" },
  );
const WaitStep = z.strictObject({ wait: z.number().int().min(1).max(MAX_WAIT_MILLISECONDS) });
const SCOPABLE_ASSERTIONS = ["visible", "notVisible", "count", "value", "containsText", "state"];

function isScopeUsable(step: { assert: unknown; within?: unknown; frame?: unknown }): boolean {
  const isScoped = step.within !== undefined || step.frame !== undefined;
  return !isScoped || SCOPABLE_ASSERTIONS.some((kind) => Object.hasOwn(step.assert as object, kind));
}

const SCOPE_MISUSE = { error: `within and frame only apply to ${SCOPABLE_ASSERTIONS.join(", ")}` };
const AssertStep = z.strictObject({ assert: AssertSchema, ...Scoping }).refine(isScopeUsable, SCOPE_MISUSE);

export const ModuleParameterValue = z.union([z.string(), z.number(), z.boolean()], { error: "expected a string, number or boolean" });
const ModuleName = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/, { error: "expected a module name such as accept-cookies" });
export const ModuleStepSchema = z.strictObject({ module: ModuleName, with: z.record(z.string(), ModuleParameterValue).optional() });

export const ActionStepSchema = z.union([NavigateStep, ClickStep, TypeStep, SelectStep, HoverStep, PressStep, WaitStep, AssertStep]);
export const StepSchema = z.union([ActionStepSchema, ModuleStepSchema]);

export const ACTION_STEP_SHAPES: Record<string, z.ZodType> = {
  navigate: NavigateStep,
  click: ClickStep,
  type: TypeStep,
  select: SelectStep,
  hover: HoverStep,
  press: PressStep,
  wait: WaitStep,
  assert: z
    .strictObject({ assert: z.unknown(), ...Scoping })
    .refine((step) => typeof step.assert !== "object" || step.assert === null || isScopeUsable(step), SCOPE_MISUSE),
};

export const TEST_STEP_SHAPES: Record<string, z.ZodType> = { ...ACTION_STEP_SHAPES, module: ModuleStepSchema };
export const BEFORE_STEP_SHAPES: Record<string, z.ZodType> = { module: ModuleStepSchema };

export type TargetScope = z.infer<typeof TargetScopeSchema>;
export type Step = z.infer<typeof StepSchema>;
export type ActionStep = z.infer<typeof ActionStepSchema>;
export type ModuleStep = z.infer<typeof ModuleStepSchema>;
