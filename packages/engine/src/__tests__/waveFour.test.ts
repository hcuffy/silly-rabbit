import { describe, expect, it } from "vitest";
import { runJudge } from "../judge.js";
import { probeClaudeCli } from "../llm/providerAvailability.js";
import { redactReadableSnapshot } from "../redactReadableSnapshot.js";

const TABLE = [
  "- table:",
  "  - rowgroup:",
  '    - row "Name API key":',
  '      - columnheader "Name"',
  '      - columnheader "API key"',
  "  - rowgroup:",
  '    - row "prod hunter2":',
  '      - cell "prod"',
  '      - cell "hunter2"',
].join("\n");

describe("sensitive table columns", () => {
  it("redacts the cells under a sensitive column header and keeps the others", () => {
    const redacted = redactReadableSnapshot(TABLE);

    expect(redacted).not.toContain("hunter2");
    expect(redacted).toContain('cell "prod"');
    expect(redacted).toContain('columnheader "API key"');
  });
});

describe("claude CLI probe", () => {
  it("is unavailable when the executable is missing", async () => {
    await expect(probeClaudeCli("/nonexistent/claude")).resolves.toBe(false);
  });

  it("is unverified when the executable cannot report its login state", async () => {
    await expect(probeClaudeCli("/bin/echo")).resolves.toBe("unverified");
  });
});

describe("judge failure message", () => {
  it("names the provider of the failing model", async () => {
    const outcome = await runJudge(
      { charter: "c", screenId: "s", baselineAriaSnapshotMasked: "- a", currentAriaSnapshotMasked: "- b" },
      {
        clientFactory: () => ({ messages: { create: () => Promise.reject(new Error("401")) } }),
        sonnetModel: "gpt-5.1",
        opusModel: "gpt-5.1",
        modelPricing: { "gpt-5.1": { inputPerMTok: 1, outputPerMTok: 1 } },
      },
    );

    expect(outcome.reasoning).toContain("Set OPENAI_API_KEY");
  });
});
