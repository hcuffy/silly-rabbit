export const SCRIPTED_CHARTER_PATTERN = /location/i;

export const UNSUPPORTED_SCRIPTED_CHARTER_MESSAGE =
  "Charter mode only runs the scripted locations flow. Mention locations in the charter, or switch Run mode to Agent in Advanced options.";

export function isUnsupportedScriptedCharter(mode: string, charter: string | undefined): boolean {
  return mode === "charter" && charter !== undefined && !isScriptedCharterSupported(charter);
}

export function isScriptedCharterSupported(charter: string): boolean {
  return SCRIPTED_CHARTER_PATTERN.test(charter);
}
