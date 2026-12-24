export const EXPLORER_CHARTER_PREFIX = "explorer: ";

export function isExplorerRun(run: { charter: string }): boolean {
  return run.charter.startsWith(EXPLORER_CHARTER_PREFIX);
}
