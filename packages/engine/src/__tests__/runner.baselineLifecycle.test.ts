import { describe, expect, it } from "vitest";
import { buildAcceptedBaseline, runEngineLoop } from "../runner.js";
import { deriveScreenId } from "../screenId.js";
import type { CapturedObservation, EngineLoopInput, EngineLoopOutput } from "../types.js";

const URL = "https://dev.rabbit.example/orders";
const PLAIN = '- heading "Orders" [level=1]\n- paragraph: All orders are up to date';

function page(overrides: Partial<CapturedObservation> = {}): CapturedObservation {
  return { url: URL, ariaSnapshot: PLAIN, ...overrides };
}

function dialog(name: string, body: string): CapturedObservation {
  return page({ ariaSnapshot: `${PLAIN}\n- dialog "${name}":\n  - paragraph: ${body}` });
}

function run(overrides: Partial<EngineLoopInput>): Promise<EngineLoopOutput> {
  return runEngineLoop({
    runId: "run-2",
    charter: "test the orders flow",
    observations: [],
    existingBaselines: [],
    existingFindings: [],
    judge: {
      clientFactory: () => ({
        messages: {
          create: () => {
            throw new Error("judge unavailable");
          },
        },
      }),
    },
    ...overrides,
  });
}

function learn(...observations: CapturedObservation[]): Promise<EngineLoopOutput> {
  return run({ runId: "run-1", observations });
}

describe("unexpected states on a baselined page", () => {
  it("reports a new dialog instead of learning it, on every run until accepted", async () => {
    const { baselines } = await learn(page());
    const expired = dialog("Session expired", "Please sign in again");

    const second = await run({ observations: [expired], existingBaselines: baselines });
    const third = await run({ runId: "run-3", observations: [expired], existingBaselines: baselines, existingFindings: second.findings });

    expect(second.baselines).toEqual([]);
    expect(second.findings).toMatchObject([{ type: "STATE_DIVERGENCE", status: "NEW", verdict: "NEEDS_HUMAN" }]);
    expect(third.baselines).toEqual([]);
    expect(third.findings).toMatchObject([{ status: "RECURRING", verdict: "NEEDS_HUMAN" }]);
  });

  it("stops reporting the dialog once a human accepts it", async () => {
    const { baselines } = await learn(page());
    const expired = dialog("Session expired", "Please sign in again");
    const second = await run({ observations: [expired], existingBaselines: baselines });
    const accepted = buildAcceptedBaseline(second.findings[0]!, new Date())!;

    const third = await run({ runId: "run-3", observations: [expired], existingBaselines: [...baselines, accepted] });

    expect(third.findings).toEqual([]);
  });

  it("gives two distinct dialogs at one URL their own screen ids", () => {
    const first = deriveScreenId(dialog("Delete order", "This cannot be undone"));
    const second = deriveScreenId(dialog("Session expired", "Please sign in again"));

    expect(first.screenId).not.toBe(second.screenId);
    expect(first.pageId).toBe(second.pageId);
  });

  it("still learns states first seen within the run that discovers the page", async () => {
    const output = await learn(page(), dialog("Delete order", "This cannot be undone"));

    expect(output.findings).toEqual([]);
    expect(output.baselines).toHaveLength(2);
  });
});

describe("login identity", () => {
  it("keeps a separate baseline for each identity at one URL", async () => {
    const admin = page({ identity: "admin", ariaSnapshot: `${PLAIN}\n- button "Manage users"` });
    const { baselines } = await learn(admin);

    const other = await run({ observations: [page({ identity: "basic" })], existingBaselines: baselines });

    expect(other.findings).toEqual([]);
    expect(other.baselines).toHaveLength(1);
    expect(other.baselines[0]!.screenId).not.toBe(baselines[0]!.screenId);
  });
});

describe("incomplete pages", () => {
  it.each([
    { label: "still loading", overrides: { renderPending: true } },
    { label: "a document error shell", overrides: { httpErrors: [{ method: "GET", url: URL, status: 404 }] } },
    { label: "a first-party server error", overrides: { httpErrors: [{ method: "GET", url: `${URL}/data`, status: 500 }] } },
  ])("never saves $label as a baseline", async ({ overrides }) => {
    const output = await learn(page(overrides));

    expect(output.baselines).toEqual([]);
  });

  it("reports a still-loading dialog on a baselined page", async () => {
    const { baselines } = await learn(page());
    const loading = { ...dialog("Saving", "One moment"), renderPending: true };

    const output = await run({ observations: [loading], existingBaselines: baselines });

    expect(output.baselines).toEqual([]);
    expect(output.findings).toMatchObject([{ audit: { rule: "render-stalled" } }]);
  });

  it("still learns a page when only a third-party request fails", async () => {
    const output = await learn(page({ httpErrors: [{ method: "GET", url: "https://stats.other.example/hit", status: 500 }] }));

    expect(output.baselines).toHaveLength(1);
  });
});
