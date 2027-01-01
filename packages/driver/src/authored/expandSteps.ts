import { ActionStepSchema, PARAMETER_EXPRESSION, type ModuleStep, type RabbitTest, type Step } from "@silly-rabbit/format";
import { AuthoredTestError } from "./errors.js";
import type { LoadedModule, PlannedStep, StepSection } from "./types.js";

type Parameters = Record<string, string | number | boolean>;

interface Scope {
  section: StepSection;
  chain: string[];
  parameters: Parameters;
  usedParameters: Set<string>;
}

function interpolate(value: unknown, scope: Scope): unknown {
  if (typeof value === "string") {
    return value.replace(PARAMETER_EXPRESSION, (_expression, name: string) => {
      if (!Object.hasOwn(scope.parameters, name)) {
        throw new AuthoredTestError(`module "${scope.chain.at(-1)}" needs parameter "${name}" which was not passed in "with"`);
      }
      scope.usedParameters.add(name);
      return String(scope.parameters[name]);
    });
  }
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, interpolate(entry, scope)]));
  }
  return value;
}

function expandModule(step: ModuleStep, scope: Scope, modules: Map<string, LoadedModule>): PlannedStep[] {
  const chain = [...scope.chain, step.module];
  if (scope.chain.includes(step.module)) {
    throw new AuthoredTestError(`module cycle detected: ${chain.join(" -> ")}`);
  }
  const loaded = modules.get(step.module);
  if (!loaded) {
    throw new AuthoredTestError(`unknown module "${step.module}"`);
  }
  const inner: Scope = { section: scope.section, chain, parameters: step.with ?? {}, usedParameters: new Set() };
  const planned = loaded.module.steps.flatMap((child) => expandStep(child, inner, modules));
  const unused = Object.keys(inner.parameters).filter((name) => !inner.usedParameters.has(name));
  if (unused.length > 0) {
    throw new AuthoredTestError(`module "${step.module}" does not use parameter(s): ${unused.join(", ")}`);
  }
  return planned;
}

function expandStep(step: Step, scope: Scope, modules: Map<string, LoadedModule>): PlannedStep[] {
  const interpolated = scope.chain.length > 0 ? (interpolate(step, scope) as Step) : step;
  if ("module" in interpolated) {
    return expandModule(interpolated, scope, modules);
  }
  const action = ActionStepSchema.safeParse(interpolated);
  if (!action.success) {
    throw new AuthoredTestError(`invalid step after parameter substitution in module "${scope.chain.at(-1)}"`);
  }
  return [{ action: action.data, origin: { section: scope.section, modules: scope.chain } }];
}

export function expandTestSteps(test: RabbitTest, modules: Map<string, LoadedModule>, baseUrl: string): PlannedStep[] {
  const expandSection = (steps: Step[], section: StepSection): PlannedStep[] =>
    steps.flatMap((step) => expandStep(step, { section, chain: [], parameters: {}, usedParameters: new Set() }, modules));
  const planned = [...expandSection(test.before ?? [], "before"), ...expandSection(test.steps, "steps")];
  const [first] = planned;
  if (!test.url && first && "navigate" in first.action) {
    return planned;
  }
  return [{ action: { navigate: test.url ?? baseUrl }, origin: { section: "url", modules: [] } }, ...planned];
}
