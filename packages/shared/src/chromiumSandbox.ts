export const CHROMIUM_SANDBOX_DISABLED_ENVIRONMENT_VARIABLE = "CHROMIUM_SANDBOX_DISABLED";

export function isChromiumSandboxDisabled(environmentValue: string | undefined): boolean {
  return environmentValue?.trim().toLowerCase() === "true";
}
