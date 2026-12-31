import { redactSensitiveQueryValues } from "@silly-rabbit/engine";
import { loadRunFileByReference, type LoadedRunFile } from "./runFiles.js";

const URL_IN_TEXT_PATTERN = /\bhttps?:\/\/[^\s"'<>`]+/gi;
const OAUTH_PARAMETER_NAMES: ReadonlySet<string> = new Set(["code", "state"]);
const CONFLICTING_FLAGS = ["config", "charter", "mode", "profile", "run"] as const;

export type ValidationFlags = Partial<Record<(typeof CONFLICTING_FLAGS)[number], string>>;

function redactText(text: string): string {
  return text.replaceAll(URL_IN_TEXT_PATTERN, (url) => redactSensitiveQueryValues(url, OAUTH_PARAMETER_NAMES));
}

function describeSettings({ name, requests }: LoadedRunFile): string {
  const runs = requests.map(({ mode, charter, target, profile, routes, budget, recordVideo, allowedActions }) => ({
    mode,
    charter: redactText(charter),
    ...(target ? { target: redactText(target) } : {}),
    ...(profile ? { profile } : {}),
    routes,
    budget,
    recordVideo: recordVideo ?? true,
    ...(allowedActions ? { allowedActions } : {}),
  }));
  return JSON.stringify({ valid: true, name, runs }, undefined, 2);
}

export async function validateRunFile(reference: string, directory: string, flags: ValidationFlags): Promise<boolean> {
  const conflicting = CONFLICTING_FLAGS.filter((flag) => flags[flag] !== undefined);
  if (conflicting.length > 0) {
    console.error(`--validate cannot be combined with ${conflicting.map((flag) => `--${flag}`).join(", ")}`);
    return false;
  }
  try {
    console.log(describeSettings(await loadRunFileByReference(reference, directory)));
    return true;
  } catch (error) {
    console.error(redactText(error instanceof Error ? error.message : String(error)));
    return false;
  }
}
