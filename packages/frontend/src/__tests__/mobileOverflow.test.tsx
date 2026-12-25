import { render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { LlmUsagePanel } from "../components/LlmUsagePanel.js";

const styles = readFileSync(resolve(import.meta.dirname, "../styles.css"), "utf8");

describe("narrow viewport overflow", () => {
  it("scrolls the model usage table inside its own region instead of the page", () => {
    const entry = { providerId: "openai" as const, model: "a-model", calls: 1, inputTokens: 1, outputTokens: 1, costUsd: 0 };
    render(<LlmUsagePanel usage={{ routing: "auto", totalInputTokens: 1, totalOutputTokens: 1, entries: [entry] }} />);

    expect(screen.getByRole("region", { name: "Model usage table" })).toContainElement(screen.getByRole("table"));
    expect(styles).toMatch(/\.llm-usage__scroll\s*\{[^}]*overflow-x:\s*auto/);
  });
});
