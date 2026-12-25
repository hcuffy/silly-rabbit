import type { AnthropicLike, AnthropicMessageResponse } from "@silly-rabbit/engine";
import type { Check, ResearchInventory } from "@silly-rabbit/shared";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { executeHappyPathCheck } from "../happyPathExecutor.js";

function research(overrides: Partial<ResearchInventory> = {}): ResearchInventory {
  return {
    featureId: "locations",
    sectionUrl: "https://dev.rabbit.example/fleet/locations",
    sectionHeading: "Locations",
    detectedLanguage: "en",
    elements: [
      { kind: "input", accessibleName: "Name", role: "textbox" },
      { kind: "button", accessibleName: "Save", role: "button" },
    ],
    entityFields: [],
    ariaSnapshotMasked: "- heading",
    capturedAt: new Date(),
    ...overrides,
  };
}

function check(overrides: Partial<Check> = {}): Check {
  return {
    description: "Submit a valid location",
    action: "submit",
    inputValues: { Name: "Test Location" },
    expectedOutcome: "the location appears in the table",
    targetElement: "Save",
    ...overrides,
  };
}

function outcomeResponse(input: unknown): AnthropicMessageResponse {
  return { content: [{ type: "tool_use", name: "submit_check_outcome", input }], usage: { input_tokens: 100, output_tokens: 50 } };
}

function fakeJudgeClient(response: AnthropicMessageResponse): AnthropicLike {
  return { messages: { create: () => Promise.resolve(response) } };
}

const HYPOTHESIS_ID = "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d";
const RUN_ID = "run-1";

describe("executeHappyPathCheck cleanup marker placement", () => {
  let browser: Browser;
  let page: Page;

  beforeAll(async () => {
    browser = await chromium.launch();
    page = await browser.newPage();
  });

  afterAll(async () => {
    await browser.close();
  });

  const passingJudge = { clientFactory: () => fakeJudgeClient(outcomeResponse({ passed: true, reasoning: "ok", confidence: 0.9 })) };

  async function submit(inputs: string, inputValues: Record<string, string>) {
    await page.setContent(`<html><body>${inputs}<button type="button">Save</button></body></html>`);
    const elements = Object.keys(inputValues).map((accessibleName) => ({ kind: "input" as const, accessibleName, role: "textbox" }));
    return executeHappyPathCheck({
      page,
      research: research({ elements: [...elements, { kind: "button", accessibleName: "Save", role: "button" }] }),
      hypothesisId: HYPOTHESIS_ID,
      check: check({ inputValues }),
      runId: RUN_ID,
      judge: passingJudge,
    });
  }

  it("marks the free-text Name field and leaves E-Mail untouched", async () => {
    await submit('<input aria-label="E-Mail" type="email" /><input aria-label="Name" />', { "E-Mail": "a@example.com", Name: "Acme" });

    expect(await page.getByRole("textbox", { name: "E-Mail" }).inputValue()).toBe("a@example.com");
    expect(await page.getByRole("textbox", { name: "Name" }).inputValue()).toMatch(/^silly-rabbit-test-[0-9a-f]{8} Acme$/);
  });

  it("submits the original values when no field is safe free text", async () => {
    const result = await submit(
      '<input aria-label="E-Mail" /><input aria-label="Code" maxlength="10" /><input aria-label="Number" inputmode="numeric" />' +
        '<input aria-label="Iban" pattern="[A-Z0-9]+" />',
      { "E-Mail": "a@example.com", Code: "AB1", Number: "42", Iban: "DE89" },
    );

    for (const [name, value] of Object.entries({ "E-Mail": "a@example.com", Code: "AB1", Number: "42", Iban: "DE89" })) {
      expect(await page.getByRole("textbox", { name }).inputValue()).toBe(value);
    }
    expect(result.cleanupFinding?.reasoning).toContain("no free-text field");
    expect(result.cleanupFinding?.reasoning).not.toContain("a@example.com");
  });

  it("keeps the judged result when the cleanup delete click throws", async () => {
    await page.setContent(`<html><body><input aria-label="Name" /><button type="button">Save</button>
      <table><tbody id="rows"></tbody></table>
      <script>
        document.querySelector("button").onclick = () => {
          const value = document.querySelector("input").value;
          document.getElementById("rows").innerHTML = "<tr><td>" + value + "</td><td><button>Delete</button></td></tr>";
        };
      </script></body></html>`);

    const result = await executeHappyPathCheck({
      page,
      research: research(),
      hypothesisId: HYPOTHESIS_ID,
      check: check(),
      runId: RUN_ID,
      judge: passingJudge,
      onBeforeRollbackDelete: () => {
        throw new Error("delete blocked");
      },
    });

    expect(result.checkOutcome.result).toBe("passed");
    expect(result.cleanupFinding?.reasoning).toContain("delete failed: delete blocked");
  });
});
