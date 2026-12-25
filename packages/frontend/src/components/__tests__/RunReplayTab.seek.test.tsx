import type { RunStep } from "@silly-rabbit/shared";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { RunDetail } from "../../lib/apiClient.js";
import { RunReplayTab } from "../RunReplayTab.js";
import { RunStepTimeline } from "../RunStepTimeline.js";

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
    stepsUsed: 2,
    llmCallsUsed: 0,
    costUsd: 0,
    testRun: null,
    findings: [],
    ...overrides,
  };
}

function getVideo(container: HTMLElement): HTMLVideoElement {
  const video = container.querySelector("video");
  if (!video) {
    throw new Error("no video element rendered");
  }
  return video;
}

function setReadyState(video: HTMLVideoElement, readyState: number): void {
  Object.defineProperty(video, "readyState", { configurable: true, value: readyState });
}

describe("RunReplayTab — step to video seek", () => {
  const steps = [makeStep(0, 0), makeStep(1, 14_250), makeStep(2, 65_000)];

  it("seeks to the end of the clicked step, where its result is on screen, and keeps it marked active", async () => {
    const { container } = render(<RunReplayTab run={makeRun({ hasVideo: true, steps })} />);
    const video = getVideo(container);
    setReadyState(video, 4);

    await userEvent.click(screen.getByRole("button", { name: /Step 2.*Jump to 0:14/ }));

    expect(video.currentTime).toBe(64.9);
    fireEvent.seeked(video);
    expect(screen.getByRole("button", { name: /Step 2/ })).toHaveAttribute("aria-current", "step");
    expect(screen.getByRole("button", { name: /Step 1/ })).not.toHaveAttribute("aria-current");
  });

  it("seeks from the keyboard with Enter and Space", async () => {
    const { container } = render(<RunReplayTab run={makeRun({ hasVideo: true, steps })} />);
    const video = getVideo(container);
    setReadyState(video, 4);
    Object.defineProperty(video, "duration", { configurable: true, value: 70 });
    const lastStep = screen.getByRole("button", { name: /Step 3/ });
    lastStep.focus();

    await userEvent.keyboard("{Enter}");
    expect(video.currentTime).toBe(70);

    video.currentTime = 0;
    await userEvent.keyboard(" ");
    expect(video.currentTime).toBe(70);
  });

  it("waits for loadedmetadata before seeking a video that has not loaded yet", async () => {
    const { container } = render(<RunReplayTab run={makeRun({ hasVideo: true, steps })} />);
    const video = getVideo(container);
    setReadyState(video, 0);

    await userEvent.click(screen.getByRole("button", { name: /Step 2/ }));
    expect(video.currentTime).toBe(0);

    fireEvent(video, new Event("loadedmetadata"));
    expect(video.currentTime).toBe(64.9);
  });

  it("highlights the step the playhead has passed as the video plays", () => {
    const { container } = render(<RunReplayTab run={makeRun({ hasVideo: true, steps })} />);
    const video = getVideo(container);

    video.currentTime = 20;
    fireEvent.timeUpdate(video);

    expect(screen.getByRole("button", { name: /Step 2/ })).toHaveAttribute("aria-current", "step");
    expect(screen.getByRole("button", { name: /Step 3/ })).not.toHaveAttribute("aria-current");
  });

  it("clamps the seek to the end of a recording that is shorter than the step offset", async () => {
    const { container } = render(<RunReplayTab run={makeRun({ hasVideo: true, steps })} />);
    const video = getVideo(container);
    setReadyState(video, 4);
    Object.defineProperty(video, "duration", { configurable: true, value: 30 });

    await userEvent.click(screen.getByRole("button", { name: /Step 3/ }));

    expect(video.currentTime).toBe(30);
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY, 0])("does not clamp when the duration is %s", async (duration) => {
    const { container } = render(<RunReplayTab run={makeRun({ hasVideo: true, steps })} />);
    const video = getVideo(container);
    setReadyState(video, 4);
    Object.defineProperty(video, "duration", { configurable: true, value: duration });

    await userEvent.click(screen.getByRole("button", { name: /Step 2/ }));

    expect(video.currentTime).toBe(64.9);
  });

  it("moves the highlight when the viewer scrubs a paused video", () => {
    const { container } = render(<RunReplayTab run={makeRun({ hasVideo: true, steps })} />);
    const video = getVideo(container);

    video.currentTime = 70;
    fireEvent.seeked(video);

    expect(screen.getByRole("button", { name: /Step 3/ })).toHaveAttribute("aria-current", "step");
  });

  it("keeps a step highlighted when a route failure recorded earlier in the video is listed after it", () => {
    const { container } = render(<RunReplayTab run={makeRun({ hasVideo: true, steps: [makeStep(0, 0), makeStep(1, 10_000), makeStep(2, 5000)] })} />);
    const video = getVideo(container);

    video.currentTime = 12;
    fireEvent.seeked(video);

    expect(screen.getByRole("button", { name: /Step 2/ })).toHaveAttribute("aria-current", "step");
  });

  it("renders the formatted offset badge on each seekable step", () => {
    render(<RunReplayTab run={makeRun({ hasVideo: true, steps })} />);

    expect(screen.getByRole("button", { name: /Step 1/ })).toHaveTextContent("0:00");
    expect(screen.getByRole("button", { name: /Step 2/ })).toHaveTextContent("0:14");
    expect(screen.getByRole("button", { name: /Step 3/ })).toHaveTextContent("1:05");
  });

  it("renders no seek buttons for legacy steps that have no videoOffsetMs", () => {
    render(<RunReplayTab run={makeRun({ hasVideo: true, steps: [makeStep(0), makeStep(1, 5000)] })} />);

    expect(screen.getAllByRole("button")).toHaveLength(1);
    expect(screen.getByText("Page 0")).toBeInTheDocument();
  });

  it("renders no seek buttons when the run has no video, even if steps carry offsets", () => {
    render(<RunReplayTab run={makeRun({ hasVideo: undefined, steps })} />);

    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.getByText("Page 1")).toBeInTheDocument();
  });
});

describe("RunStepTimeline — without a seek handler", () => {
  it("renders steps as plain rows with no buttons", () => {
    render(<RunStepTimeline runId="run-1" status="COMPLETED" steps={[makeStep(0, 3000)]} />);

    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.queryByText("0:03")).not.toBeInTheDocument();
  });
});

describe("RunStepTimeline — live activity", () => {
  it.each([
    [undefined, "Exploring the next page…"],
    ["JUDGING" as const, "Judging findings…"],
  ])("with phase %s shows %s", (phase, label) => {
    render(<RunStepTimeline runId="run-1" status="RUNNING" phase={phase} steps={[]} />);

    expect(screen.getByText(label)).toBeInTheDocument();
  });
});
