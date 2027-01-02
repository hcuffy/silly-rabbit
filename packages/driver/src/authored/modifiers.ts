import type { ActionStep } from "@silly-rabbit/format";
import type { TargetModifiers } from "./types.js";

export function modifiersOf(step: ActionStep): TargetModifiers {
  const { nth, within, frame } = step as TargetModifiers;
  return { ...(nth !== undefined && { nth }), ...(within && { within }), ...(frame !== undefined && { frame }) };
}
