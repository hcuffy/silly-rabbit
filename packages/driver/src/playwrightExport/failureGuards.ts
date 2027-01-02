const ERROR_STATE_PATTERN = /\b(?:payment|order|request|save|submission|upload) failed\b|something went wrong|internal server error/i;

export interface FailureWatchOptions {
  minimumStatus: number;
  allowedStatuses?: readonly number[];
  allowedPageErrors?: readonly string[];
}

export function watchFailureLines(options: FailureWatchOptions): string[] {
  const { minimumStatus, allowedStatuses = [], allowedPageErrors = [] } = options;
  return [
    "const failures: string[] = [];",
    'page.context().on("response", (response) => {',
    `  if (response.status() >= ${minimumStatus} && !(${JSON.stringify(allowedStatuses)} as number[]).includes(response.status())) {`,
    "    failures.push(`HTTP ${response.status()} ${response.url()}`);",
    "  }",
    "});",
    'page.context().on("weberror", (webError) => {',
    "  const { message } = webError.error();",
    `  if (!(${JSON.stringify(allowedPageErrors)} as string[]).some((allowed) => message.includes(allowed))) {`,
    "    failures.push(`page error: ${message}`);",
    "  }",
    "});",
  ];
}

export function noFailuresLines(): string[] {
  return [
    'await page.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => undefined);',
    'expect(failures, "unexpected HTTP or page errors").toEqual([]);',
  ];
}

export function reportsErrorState(texts: readonly string[]): boolean {
  return texts.some((text) => ERROR_STATE_PATTERN.test(text));
}

export function noErrorStateLine(): string {
  return `await expect(page.getByText(${ERROR_STATE_PATTERN}).filter({ visible: true })).toHaveCount(0);`;
}
