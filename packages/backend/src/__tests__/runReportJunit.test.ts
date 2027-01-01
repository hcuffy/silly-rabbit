import type { Finding, Run, TestRun } from "@silly-rabbit/shared";
import { describe, expect, it } from "vitest";
import { buildRunReport } from "../runReportData.js";
import { generateRunReport, renderRunReport } from "../runReportExport.js";
import { buildReportChecks, renderRunReportJunit } from "../runReportJunit.js";
import type { FindingRepo } from "../repos/findingRepo.js";
import type { RunRepo } from "../repos/runRepo.js";

const SECRET = "tok-junit-secret-12345";
const HYPOTHESIS_ID = "11111111-1111-4111-8111-111111111111";

function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    id: "6f1c2b9e-1111-4222-8333-444455556666",
    charter: "check the form",
    mode: "smoke",
    targetBaseUrl: `https://app.example.com/?token=${SECRET}&page=2`,
    status: "COMPLETED",
    startedAt: new Date("2026-03-04T10:00:00.000Z"),
    finishedAt: new Date("2026-03-04T10:02:05.000Z"),
    stepsUsed: 3,
    llmCallsUsed: 2,
    costUsd: 0.01,
    ...overrides,
  };
}

function makeFinding(id: string, overrides: Partial<Finding> = {}): Finding {
  return {
    id,
    runId: "run",
    screenId: "/start",
    type: "CONSOLE_ERROR",
    explanation: `${id} happened`,
    evidence: {},
    dedupKey: id,
    status: "NEW",
    createdAt: new Date("2026-03-04T10:01:00.000Z"),
    updatedAt: new Date("2026-03-04T10:01:00.000Z"),
    ...overrides,
  };
}

function render(run: Run, findings: Finding[]): string {
  return renderRunReportJunit(buildRunReport(run, findings, new Date("2026-03-04T10:30:00.000Z")));
}

function caseBlock(xml: string, name: string): string {
  const blocks = xml.split("<testcase").filter((block) => block.includes(name));
  expect(blocks).toHaveLength(1);
  return blocks[0]?.split(/<\/testcase>|<\/testsuite>/)[0] ?? "";
}

const TEST_RUN = {
  testPlan: [
    {
      id: HYPOTHESIS_ID,
      happyPathCheck: { description: "saves a <name>", expectedOutcome: `row "A & B" appears` },
      boundaryCheck: { description: "rejects an empty name", expectedOutcome: "an error shows" },
    },
  ],
  checkOutcomes: [
    { hypothesisId: HYPOTHESIS_ID, check: "happy", result: "failed" },
    { hypothesisId: HYPOTHESIS_ID, check: "boundary", result: "skipped" },
    { hypothesisId: HYPOTHESIS_ID, check: "boundary", result: "timed_out" },
    { hypothesisId: HYPOTHESIS_ID, check: "happy", result: "passed" },
  ],
} as unknown as TestRun;

describe("JUnit run report", () => {
  it("passes a clean completed run", () => {
    const xml = render(makeRun(), []);

    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<testsuites ')).toBe(true);
    expect(xml).toContain('tests="1" failures="0" errors="0" skipped="0" time="125"');
    expect(xml).toContain('<testcase classname="silly-rabbit.run" name="run completed"/>');
  });

  it("maps active and unverified findings to failures and marks AI judgements", () => {
    const xml = render(makeRun(), [
      makeFinding("plain-console"),
      makeFinding("ai-regression", { type: "STATE_DIVERGENCE", verdict: "REGRESSION", confidence: 0.9 }),
      makeFinding("needs-human", { type: "STATE_DIVERGENCE", verdict: "NEEDS_HUMAN", confidence: 0 }),
      makeFinding("ai-intended", { type: "STATE_DIVERGENCE", verdict: "INTENDED_CHANGE", confidence: 0.8 }),
      makeFinding("already-dismissed", { status: "DISMISSED" }),
    ]);

    expect(caseBlock(xml, "plain-console happened")).toContain("<failure ");
    expect(caseBlock(xml, "plain-console happened")).not.toContain("[AI]");
    expect(caseBlock(xml, "ai-regression happened")).toContain('name="[AI] ai-regression happened');
    expect(caseBlock(xml, "ai-regression happened")).toContain("<failure ");
    expect(caseBlock(xml, "needs-human happened")).toContain('<failure type="STATE_DIVERGENCE" message="not verified, needs a human:');
    expect(caseBlock(xml, "ai-intended happened")).not.toMatch(/<(failure|skipped)/);
    expect(xml).not.toContain("already-dismissed");
    expect(xml).toContain('tests="5" failures="3" errors="0" skipped="0"');
  });

  it("maps explorer checks: failed to failure, skipped and timed out to skipped", () => {
    const report = buildRunReport(makeRun({ mode: "charter" }), [], new Date("2026-03-04T10:30:00.000Z"));
    const xml = renderRunReportJunit({ ...report, checks: buildReportChecks(TEST_RUN) });

    expect(xml).toContain('name="[AI] saves a &lt;name&gt;"');
    expect(xml).toContain("expected: row &quot;A &amp; B&quot; appears");
    expect(xml).toContain('tests="5" failures="1" errors="0" skipped="2"');
    expect(xml).toContain('<skipped message="not verified: the check timed out"></skipped>');
  });

  it("fails a check nobody could verify, the same as its finding", () => {
    const testRun = {
      testPlan: TEST_RUN.testPlan,
      checkOutcomes: [{ hypothesisId: HYPOTHESIS_ID, check: "happy", result: "failed", unverified: true }],
    } as unknown as TestRun;
    const unsure = makeFinding("unsure-check", { type: "BEHAVIOR_CHECK_FAILED", verdict: "NEEDS_HUMAN", confidence: 0.2 });
    const report = buildRunReport(makeRun({ mode: "charter" }), [unsure], new Date("2026-03-04T10:30:00.000Z"));

    const xml = renderRunReportJunit({ ...report, checks: buildReportChecks(testRun) });

    expect(xml).toContain('tests="3" failures="2" errors="0" skipped="0"');
    expect(caseBlock(xml, "saves a &lt;name&gt;")).toContain('<failure type="unverified" message="not verified, needs a human">');
  });

  it("fails a completed run whose agent goal was never verified", () => {
    const agent: NonNullable<Run["agent"]> = {
      turnsUsed: 1,
      actionsExecuted: 1,
      stopReason: "goal_reported",
      goalClaimed: true,
      endStateVerified: false,
      verificationNotes: [],
      actionsBlockedByScenario: 0,
      safetyChecksRaised: 0,
    };

    const xml = render(makeRun({ mode: "agent", agent }), []);

    expect(caseBlock(xml, "agent goal verified")).toContain('<failure type="unverified" message="not verified: The claim was not verified">');
    expect(xml).toContain('tests="1" failures="1" errors="0" skipped="0"');
  });

  it.each([
    ["FAILED", "<error "],
    ["CANCELLED", "<skipped "],
    ["RUNNING", "<skipped "],
  ] as const)("never reports a %s run as passed", (status, element) => {
    expect(caseBlock(render(makeRun({ status, error: "browser crashed" }), []), "run completed")).toContain(element);
  });

  it("redacts secrets, escapes markup and drops characters XML cannot carry", () => {
    const hostile = `</failure><x a="1">]]> \u0000\u0008\uFFFF \uD800 end https://app.example.com/?token=${SECRET}`;
    const xml = render(makeRun({ error: hostile, status: "FAILED" }), [makeFinding("x", { explanation: hostile })]);

    expect(xml).not.toContain(SECRET);
    expect(xml).not.toContain("<x ");
    expect(xml).toContain("&lt;x a=&quot;1&quot;&gt;");
    for (const forbidden of ["\u0000", "\u0008", "\uFFFF"]) {
      expect(xml).not.toContain(forbidden);
    }
    expect(xml).not.toMatch(/\p{Surrogate}/u);
  });

  it("loads explorer checks only for the JUnit format", async () => {
    let lookups = 0;
    const deps = {
      runRepo: { get: () => Promise.resolve(makeRun()) } as unknown as RunRepo,
      findingRepo: { listByRun: () => Promise.resolve([]) } as unknown as FindingRepo,
      testRunRepo: {
        getByRunId: () => {
          lookups += 1;
          return Promise.resolve(TEST_RUN);
        },
      },
    };

    const json = await generateRunReport("run", deps, "json");
    const junit = await generateRunReport("run", deps, "junit");

    expect(json?.checks).toBeUndefined();
    expect(lookups).toBe(1);
    expect(renderRunReport(junit!, "junit")).toContain("silly-rabbit.checks.happy");
  });
});
