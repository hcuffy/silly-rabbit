import { EXPLORER_CHARTER_PREFIX, type RunStep } from "@silly-rabbit/shared";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { RunDetail } from "../../lib/apiClient.js";
import { RunReplayTab } from "../RunReplayTab.js";

function makeStep(index: number, videoOffsetMs?: number): RunStep {
  return {
    index,
    url: `https://dev.example/page-${index}`,
    title: `Page ${index}`,
    observedAt: new Date("2026-01-01T00:00:00Z"),
    consoleErrorCount: 0,
    httpErrorCount: 0,
    ...(videoOffsetMs === undefined ? {} : { videoOffsetMs }),
  };
}

function makeRun(overrides: Partial<RunDetail>): RunDetail {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    charter: "check",
    mode: "agent",
    targetBaseUrl: "https://dev.example",
    status: "COMPLETED",
    startedAt: new Date(),
    stepsUsed: 3,
    llmCallsUsed: 0,
    costUsd: 0,
    testRun: null,
    findings: [],
    hasVideo: true,
    steps: [makeStep(0, 0), makeStep(1, 14_000), makeStep(2, 65_000)],
    ...overrides,
  };
}

function renderVideo(overrides: Partial<RunDetail> = {}): HTMLVideoElement {
  const { container } = render(<RunReplayTab run={makeRun(overrides)} />);
  const video = container.querySelector("video");
  if (!video) {
    throw new Error("no video element rendered");
  }
  Object.defineProperty(video, "readyState", { configurable: true, value: 4 });
  Object.defineProperty(video, "duration", { configurable: true, value: 70 });
  return video;
}

function currentStep(): string | null {
  return screen.queryAllByRole("button").find((button) => button.getAttribute("aria-current") === "step")?.textContent ?? null;
}

const previous = () => screen.getByRole("button", { name: "Previous step" });
const next = () => screen.getByRole("button", { name: "Next step" });

describe("RunReplayTab — playback controls", () => {
  it("steps forwards and backwards, seeking and highlighting like a timeline click", async () => {
    const user = userEvent.setup();
    const video = renderVideo();
    expect(previous()).toHaveAttribute("aria-disabled", "true");

    await user.click(next());
    expect(video.currentTime).toBe(13.9);
    fireEvent.seeked(video);
    expect(currentStep()).toContain("Page 0");

    await user.click(next());
    fireEvent.seeked(video);
    expect(currentStep()).toContain("Page 1");

    await user.click(previous());
    expect(video.currentTime).toBe(13.9);
    fireEvent.seeked(video);
    expect(currentStep()).toContain("Page 0");
  });

  it("works from the keyboard and keeps focus at the last step", async () => {
    const user = userEvent.setup();
    const video = renderVideo();
    next().focus();

    for (let press = 0; press < 3; press++) {
      await user.keyboard("{Enter}");
      fireEvent.seeked(video);
    }

    expect(currentStep()).toContain("Page 2");
    expect(next()).toHaveAttribute("aria-disabled", "true");
    expect(next()).toHaveFocus();
    video.currentTime = 1;
    await user.keyboard(" ");
    expect(video.currentTime).toBe(1);
  });

  it("follows the playhead and visits steps in recording order", async () => {
    const user = userEvent.setup();
    const video = renderVideo({ steps: [makeStep(0, 0), makeStep(1, 30_000), makeStep(2, 10_000)] });
    video.currentTime = 12;
    fireEvent.timeUpdate(video);

    await user.click(next());
    fireEvent.seeked(video);

    expect(currentStep()).toContain("Page 1");
  });

  it("sets the playback speed and reflects a change made in the browser's own menu", async () => {
    const user = userEvent.setup();
    const video = renderVideo();
    const speed = screen.getByRole("combobox", { name: "Playback speed" });

    await user.selectOptions(speed, "2");
    expect(video.playbackRate).toBe(2);
    expect(video.defaultPlaybackRate).toBe(2);

    video.playbackRate = 0.75;
    fireEvent(video, new Event("ratechange"));
    expect(speed).toHaveValue("0.75");
  });

  it.each<[string, Partial<RunDetail>]>([
    ["an explorer run", { charter: `${EXPLORER_CHARTER_PREFIX}locations` }],
    ["legacy steps without offsets", { steps: [makeStep(0), makeStep(1)] }],
    ["a single seekable step", { steps: [makeStep(0, 0)] }],
  ])("offers speed but no step buttons for %s", (_label, overrides) => {
    renderVideo(overrides);

    expect(screen.getByRole("combobox", { name: "Playback speed" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Next step" })).not.toBeInTheDocument();
  });
});
