import { deriveFingerprint, type FingerprintResult } from "@silly-rabbit/engine";
import type { Finding } from "@silly-rabbit/shared";
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateReproSpec } from "../reproSpec.js";

const playwrightCli = join(dirname(createRequire(import.meta.url).resolve("@playwright/test/package.json")), "cli.js");
const packageDirectory = fileURLToPath(new URL("../..", import.meta.url));

const healthyPage = `<h1>Locations</h1>
<p>Updated 2027-01-01T10:15:00Z, 5 minutes ago, 08:35Uhr</p>
<p>Total 1.234,50 for id 123e4567-e89b-12d3-a456-426614174000</p>
<div role="status">Saved</div>
<ul><li><a href="/north">North: 12 vehicles</a></li></ul>
<label><input type="checkbox" checked> Active</label>
<button>Add location</button>`;

const polling = "<script>setInterval(() => fetch('/poll'), 100)</script>";
const unrelatedErrors = "<script>console.error('unrelated noise'); fetch('/gone')</script>";

interface ReproCase {
  name: string;
  type: Finding["type"];
  healthy: string;
  broken: string;
  evidence: (baseUrl: string) => Finding["evidence"] | Promise<Finding["evidence"]>;
}

const divergence: ReproCase = {
  name: "divergence",
  type: "STATE_DIVERGENCE",
  healthy: healthyPage,
  broken: healthyPage.replace("<button>Add location</button>", ""),
  evidence: async () => ({ ariaSnapshotBefore: await baselineOf(healthyPage), ariaSnapshot: "- heading" }),
};

function textDivergence(name: string, healthy: string, broken: string): ReproCase {
  return {
    ...divergence,
    name,
    healthy,
    broken,
    evidence: async () => {
      const before = await fingerprintOf(healthy);
      const after = await fingerprintOf(broken);
      return {
        ariaSnapshotBefore: before.textSnapshot,
        ariaSnapshot: after.textSnapshot,
        structureSnapshotBefore: before.ariaSnapshotMasked,
      };
    },
  };
}

const quotedNamePage = `${healthyPage}<h2>Order: "A"</h2><h3>Plain "B"</h3><div role="alert">Check: "C"</div>`;

const saveChangesPage = `${healthyPage}<button>Save changes</button>`;

const reproCases: ReproCase[] = [
  divergence,
  textDivergence("divergence in copy only", healthyPage, healthyPage.replace("<h1>Locations</h1>", "<h1>Payment failed</h1>")),
  textDivergence("divergence adding a shorter label", saveChangesPage, `${saveChangesPage}<button>Save</button>`),
  textDivergence("divergence beside quoted names", quotedNamePage, quotedNamePage.replace("<button>Add location</button>", "")),
  {
    name: "HTTP error with an id in the middle of the path",
    type: "HTTP_ERROR",
    healthy: "<h1>Ok</h1>",
    broken: `<h1>Ok</h1><script>fetch('/missing/456/items')</script>`,
    evidence: (baseUrl) => ({ networkErrors: [{ method: "GET", url: `${baseUrl}missing/123/items`, status: 410 }] }),
  },
  { ...divergence, name: "divergence on a polling page", healthy: healthyPage + polling },
  {
    name: "console error beside an unrelated one",
    type: "CONSOLE_ERROR",
    healthy: `<h1>Ok</h1>${unrelatedErrors}`,
    broken: `<h1>Ok</h1>${unrelatedErrors}<script>console.error('Order 456 failed at 10:15')</script>`,
    evidence: () => ({ consoleMessages: ["Order 123 failed at 08:35"] }),
  },
  {
    name: "HTTP error beside an unrelated one",
    type: "HTTP_ERROR",
    healthy: `<h1>Ok</h1>${unrelatedErrors}`,
    broken: `<h1>Ok</h1>${unrelatedErrors}<script>fetch('/missing/456?page=2')</script>`,
    evidence: (baseUrl) => ({ networkErrors: [{ method: "GET", url: `${baseUrl}missing/123`, status: 410 }] }),
  },
  { name: "blank screen", type: "BLANK_SCREEN", healthy: `<h1>Ok</h1>${polling}`, broken: "", evidence: () => ({}) },
];

async function baselineOf(pageBody: string): Promise<string> {
  return (await fingerprintOf(pageBody)).ariaSnapshotMasked;
}

async function fingerprintOf(pageBody: string): Promise<FingerprintResult> {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(pageBody);
    return deriveFingerprint(await page.ariaSnapshot({ boxes: true }));
  } finally {
    await browser.close();
  }
}

function findingOf(type: Finding["type"], evidence: Finding["evidence"] = {}): Finding {
  return {
    id: "11111111-1111-1111-1111-111111111111",
    runId: "run-1",
    screenId: "abc123",
    type,
    evidence,
    dedupKey: "dedup-1",
    status: "NEW",
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

describe("generateReproSpec", () => {
  let server: Server;
  let baseUrl: string;
  let directory: string;
  let body = "";

  beforeAll(async () => {
    server = createServer((request, response) => {
      response.writeHead(/^\/(missing|gone)/.test(request.url ?? "") ? 404 : 200, { "content-type": "text/html" });
      response.end(`<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,">${body}`);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
    directory = await mkdtemp(join(packageDirectory, ".repro-run-"));
  });

  afterAll(async () => {
    server.close();
    await rm(directory, { recursive: true, force: true });
  });

  async function specPasses(spec: string, pageBody: string): Promise<boolean> {
    body = pageBody;
    await writeFile(join(directory, "generated.spec.ts"), spec, "utf8");
    const playwrightArguments = [playwrightCli, "test", "--reporter=line", "--output=results"];
    return new Promise((resolve) => {
      execFile(process.execPath, playwrightArguments, { cwd: directory }, (error, stdout) => resolve(!error && stdout.includes("1 passed")));
    });
  }

  it.each(reproCases)("$name: spec fails on the broken page and passes on the fixed page", { timeout: 90_000 }, async (reproCase) => {
    const finding = findingOf(reproCase.type, await reproCase.evidence(baseUrl));
    const spec = generateReproSpec({ finding, url: baseUrl });

    expect(spec).not.toContain("@silly-rabbit/");
    expect(await specPasses(spec, reproCase.broken)).toBe(false);
    expect(await specPasses(spec, reproCase.healthy)).toBe(true);
  });

  it.each(["BEHAVIOR_CHECK_FAILED", "CONSOLE_ERROR", "HTTP_ERROR"] as const)("marks %s without checkable evidence as fixme", (type) => {
    const spec = generateReproSpec({ finding: findingOf(type), url: baseUrl });

    expect(spec).toContain("test.fixme(");
    expect(spec).not.toContain("@silly-rabbit/");
  });
});
