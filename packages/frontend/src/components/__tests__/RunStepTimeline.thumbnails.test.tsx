import type { RunStep } from "@silly-rabbit/shared";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, describe, expect, it } from "vitest";
import { RunStepTimeline } from "../RunStepTimeline.js";

function makeStep(index: number, hasScreenshot: boolean): RunStep {
  return {
    index,
    url: `https://dev.example/page-${index}`,
    title: `Page ${index}`,
    observedAt: new Date("2026-01-01T00:00:00Z"),
    consoleErrorCount: 0,
    httpErrorCount: 0,
    ...(hasScreenshot ? { hasScreenshot } : {}),
  };
}

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.open = false;
    this.dispatchEvent(new Event("close"));
  };
});

describe("RunStepTimeline — step screenshots", () => {
  it("renders a lazy thumbnail only for steps that have a screenshot, including ones arriving live", () => {
    const { rerender } = render(<RunStepTimeline runId="run-1" status="RUNNING" steps={[makeStep(0, false)]} />);
    expect(screen.queryByRole("img")).toBeNull();

    rerender(<RunStepTimeline runId="run-1" status="RUNNING" steps={[makeStep(0, false), makeStep(1, true)]} />);

    const image = screen.getByRole("img", { name: "Screenshot of step 2: Page 1" });
    expect(image.getAttribute("src")).toMatch(/\/runs\/run-1\/steps\/1\/screenshot$/);
    expect(image.getAttribute("loading")).toBe("lazy");
  });

  it("opens the preview, closes it, and returns focus to the thumbnail", async () => {
    render(<RunStepTimeline runId="run-1" status="COMPLETED" steps={[makeStep(0, true)]} />);
    const trigger = screen.getByRole("button", { name: "Enlarge screenshot of step 1" });

    await userEvent.click(trigger);
    expect(screen.getByRole("dialog", { name: "Screenshot of step 1: Page 0" })).toBeTruthy();

    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("replaces a screenshot that fails to load with a text placeholder", () => {
    render(<RunStepTimeline runId="run-1" status="COMPLETED" steps={[makeStep(0, true)]} />);

    fireEvent.error(screen.getByRole("img"));

    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.getByText("Screenshot unavailable")).toBeTruthy();
  });
});
