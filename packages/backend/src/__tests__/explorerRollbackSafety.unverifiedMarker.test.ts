import type { AnthropicLike, AnthropicMessageResponse } from "@silly-rabbit/engine";
import { executeBoundaryCheck } from "@silly-rabbit/explorer";
import type { BoundaryCheck, ResearchInventory } from "@silly-rabbit/shared";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertRollbackDeleteAllowed } from "../safety.js";

const RESEARCH: ResearchInventory = {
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
};

const CHECK: BoundaryCheck = {
  description: "Submit with a long name",
  action: "submit",
  inputValues: { Name: "Test Location" },
  expectedOutcome: "the location is saved",
  targetElement: "Save",
  category: "long_string",
};

const PASSING_JUDGE_RESPONSE: AnthropicMessageResponse = {
  content: [{ type: "tool_use", name: "submit_check_outcome", input: { passed: true, reasoning: "ok", confidence: 0.9 } }],
  usage: { input_tokens: 100, output_tokens: 50 },
};

const MARKER_ONLY_IN_ACCESSIBILITY_TREE_PAGE = `
  <html><body>
    <h1>Locations</h1>
    <input aria-label="Name" />
    <button type="button" id="save">Save</button>
    <table>
      <tr><th>Name</th><th>Actions</th></tr>
    </table>
    <script>
      document.getElementById('save').addEventListener('click', () => {
        const name = document.querySelector('input[aria-label="Name"]').value;
        const row = document.createElement('tr');
        row.setAttribute('aria-label', name);
        row.innerHTML = '<td>Stored without visible marker</td>' +
          '<td><button type="button" onclick="this.closest(\\'tr\\').remove()">Delete</button></td>';
        document.querySelector('table').appendChild(row);
      });
    </script>
  </body></html>
`;

describe("executeBoundaryCheck with the real assertRollbackDeleteAllowed — an unverifiable marker degrades to FAILED, never a thrown error", () => {
  let browser: Browser;
  let page: Page;

  beforeAll(async () => {
    browser = await chromium.launch();
    page = await browser.newPage();
  });

  afterAll(async () => {
    await browser.close();
  });

  it("keeps the rollback-failure finding and the check outcome when the marker cannot be verified on a live row", async () => {
    await page.setContent(MARKER_ONLY_IN_ACCESSIBILITY_TREE_PAGE);
    const client: AnthropicLike = { messages: { create: () => Promise.resolve(PASSING_JUDGE_RESPONSE) } };

    const result = await executeBoundaryCheck({
      page,
      research: RESEARCH,
      hypothesisId: "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
      check: CHECK,
      runId: "run-1",
      judge: { clientFactory: () => client },
      onBeforeRollbackDelete: (action, verifiedMarkerMatch) => assertRollbackDeleteAllowed(action, verifiedMarkerMatch),
    });

    expect(result.checkOutcome.result).toBe("passed");
    expect(result.rollback).toEqual({ status: "FAILED", reason: "marker not verified on a single live row" });
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]?.reasoning).toContain("Rollback failed (marker not verified on a single live row)");
    expect(result.findings[0]?.reasoning).toMatch(/marker: silly-rabbit-test-[0-9a-f]{8}/);
    expect(await page.getByRole("row").count()).toBe(2);
  });
});
