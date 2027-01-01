import { redactUrlCredentials, type Finding } from "@silly-rabbit/shared";
import { snapshotMaskSource } from "./reproSpecSnapshotMask.js";

export interface ReproSpecInput {
  finding: Finding;
  url: string;
}

interface ReproBody {
  helpers?: string;
  beforeVisit?: string;
  assertion: string;
}

function divergenceBody(expectedSnapshot: string): ReproBody {
  return {
    helpers: snapshotMaskSource(),
    assertion: `await expect.poll(async () => maskSnapshot(await page.ariaSnapshot({ boxes: true }))).toBe(${JSON.stringify(expectedSnapshot)});`,
  };
}

function reproBody({ type, evidence }: Finding): ReproBody | undefined {
  if (type === "STATE_DIVERGENCE" && evidence.ariaSnapshotBefore !== undefined) {
    return divergenceBody(evidence.ariaSnapshotBefore);
  }
  if (type === "CONSOLE_ERROR") {
    return {
      beforeVisit: `const consoleErrors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") {
      consoleErrors.push(message.text());
    }
  });
  page.on("pageerror", (error) => consoleErrors.push(error.message));`,
      assertion: "expect(consoleErrors).toEqual([]);",
    };
  }
  if (type === "HTTP_ERROR") {
    return {
      beforeVisit: `const httpErrors: string[] = [];
  page.on("response", (response) => {
    if (response.status() >= 400) {
      httpErrors.push(response.status() + " " + response.url());
    }
  });`,
      assertion: "expect(httpErrors).toEqual([]);",
    };
  }
  if (type === "BLANK_SCREEN") {
    return { assertion: `await expect.poll(async () => (await page.ariaSnapshot()).trim()).not.toBe("");` };
  }
  return undefined;
}

function renderSpec({ finding, url }: ReproSpecInput): string {
  const title = JSON.stringify(`repro: ${finding.type} on screen ${finding.screenId}`);
  const body = reproBody(finding);

  if (!body) {
    return `import { test } from "@playwright/test";

test.fixme(${title}, async ({ page }) => {
  await page.goto(${JSON.stringify(url)});
});
`;
  }

  const helpers = body.helpers ? `\n${body.helpers}` : "";
  const beforeVisit = body.beforeVisit ? `  ${body.beforeVisit}\n` : "";
  return `import { expect, test } from "@playwright/test";
${helpers}
test(${title}, async ({ page }) => {
${beforeVisit}  await page.goto(${JSON.stringify(url)});
  await page.waitForLoadState("networkidle");
  ${body.assertion}
});
`;
}

export function generateReproSpec(input: ReproSpecInput): string {
  return redactUrlCredentials(renderSpec(input));
}
