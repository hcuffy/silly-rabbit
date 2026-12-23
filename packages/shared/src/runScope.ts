import { z } from "zod";

export const MAX_ROUTES_PER_LIST = 100;

export const ConcreteRoutePathSchema = z.string().regex(/^\/(?!\/)[^\s?#*]*$/, {
  error: "expected a path starting with / and no wildcard, query string or fragment, such as /locations",
});

export const RoutePatternSchema = z.string().regex(/^\/(?!\/)[^\s?#]*$/, {
  error: "expected a path pattern starting with /, such as /admin/** or /logout, with no query string or fragment",
});

export const RouteScopeSchema = z.strictObject({
  include: z.array(ConcreteRoutePathSchema).max(MAX_ROUTES_PER_LIST).optional(),
  exclude: z.array(RoutePatternSchema).max(MAX_ROUTES_PER_LIST).optional(),
});

export const RunBudgetSchema = z.strictObject({
  maxUsdPerRun: z.number().finite().positive().optional(),
  maxLlmCalls: z.number().int().positive().optional(),
  maxSteps: z.number().int().positive().optional(),
});

export type RouteScope = z.infer<typeof RouteScopeSchema>;
export type RunBudget = z.infer<typeof RunBudgetSchema>;

export function lowerBudgetCap(operatorCap: number | undefined, requestedCap: number | undefined): number | undefined {
  if (operatorCap === undefined || requestedCap === undefined) {
    return operatorCap ?? requestedCap;
  }
  return Math.min(operatorCap, requestedCap);
}

export function describeSmokeCharter(subject: string): string {
  return `smoke check: ${subject}`;
}
