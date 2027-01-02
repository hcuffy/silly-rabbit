import { redactUrlCredentials, type Finding } from "@silly-rabbit/shared";
import { consoleSignature, consoleSignatureSource, httpSignature, httpSignatureSource } from "./reproSpecErrorSignature.js";
import { reproPreamble, type ReproSetup } from "./reproSpecSetup.js";
import { snapshotMaskSource } from "./reproSpecSnapshotMask.js";
import { textAssertions } from "./reproSpecText.js";

export interface ReproSpecInput {
  finding: Finding;
  url: string;
  setup?: ReproSetup;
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

function consoleBody(messages: string[]): ReproBody {
  return {
    helpers: consoleSignatureSource(),
    beforeVisit: `const consoleErrors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") {
      consoleErrors.push(consoleSignature(message.text()));
    }
  });
  page.on("pageerror", (error) => consoleErrors.push(consoleSignature(error.message)));`,
    assertion: `for (const recorded of ${JSON.stringify(messages.map(consoleSignature))}) {
    expect(consoleErrors).not.toContain(recorded);
  }`,
  };
}

function httpBody(signatures: string[]): ReproBody {
  return {
    helpers: httpSignatureSource(),
    beforeVisit: `const httpErrors: string[] = [];
  page.on("response", (response) => {
    if (response.status() >= 400) {
      httpErrors.push(httpSignature(response.request().method(), response.url(), response.status()));
    }
  });`,
    assertion: `for (const recorded of ${JSON.stringify(signatures)}) {
    expect(httpErrors).not.toContain(recorded);
  }`,
  };
}

function reproBody({ type, evidence }: Finding): ReproBody | undefined {
  if (type === "STATE_DIVERGENCE" && evidence.ariaSnapshotBefore !== undefined) {
    const { ariaSnapshot = "", ariaSnapshotBefore, structureSnapshotBefore } = evidence;
    if (structureSnapshotBefore === undefined) {
      return divergenceBody(ariaSnapshotBefore);
    }
    const structure = divergenceBody(structureSnapshotBefore);
    return { ...structure, assertion: [structure.assertion, ...textAssertions(ariaSnapshotBefore, ariaSnapshot)].join("\n  ") };
  }
  if (type === "CONSOLE_ERROR" && evidence.consoleMessages?.length) {
    return consoleBody(evidence.consoleMessages);
  }
  if (type === "HTTP_ERROR" && evidence.networkErrors?.length) {
    return httpBody(evidence.networkErrors.map(httpSignature));
  }
  if (type === "BLANK_SCREEN") {
    return { assertion: `await expect.poll(async () => (await page.ariaSnapshot()).trim()).not.toBe("");` };
  }
  return undefined;
}

const indent = (lines: string[]): string => lines.map((line) => `  ${line}\n`).join("");

function renderSpec({ finding, url, setup }: ReproSpecInput): string {
  const title = JSON.stringify(`repro: ${finding.type} on screen ${finding.screenId}`);
  const body = reproBody(finding);
  const { declarations, fixtures, loginLines, visitLines } = reproPreamble(url, setup);
  const signature = `async ({ ${fixtures.join(", ")} }) => {`;
  const declared = declarations.map((block) => `\n${block}\n`).join("");
  const usesExpect = body !== undefined || [...declarations, ...visitLines].join("\n").includes("expect");
  const imports = `import { ${usesExpect ? "expect, test" : "test"} } from "@playwright/test";\n`;

  if (!body) {
    return `${imports}${declared}
test.fixme(${title}, ${signature}
${indent([...loginLines, ...visitLines])}});
`;
  }

  const helpers = body.helpers ? `\n${body.helpers}` : "";
  const beforeVisit = body.beforeVisit ? `  ${body.beforeVisit}\n` : "";
  return `${imports}${declared}${helpers}
test(${title}, ${signature}
${indent(loginLines)}${beforeVisit}${indent(visitLines)}  await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => undefined);
  ${body.assertion}
});
`;
}

export function generateReproSpec(input: ReproSpecInput): string {
  return redactUrlCredentials(renderSpec(input));
}
