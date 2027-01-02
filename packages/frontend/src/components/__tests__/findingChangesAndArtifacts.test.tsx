import type { Finding } from "@silly-rabbit/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FindingChanges } from "../FindingChanges.js";
import { RunArtifactLinks } from "../RunArtifactLinks.js";

const RUN_ID = "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d";

const FINDING: Finding = {
  id: "11111111-1111-4111-8111-111111111111",
  runId: RUN_ID,
  screenId: "screen-1",
  type: "STATE_DIVERGENCE",
  evidence: { ariaSnapshotBefore: '- heading "Orders"\n- button "Save"', ariaSnapshot: '- heading "Orders"\n- button "Delete"' },
  dedupKey: "dedup",
  status: "NEW",
  screenshotPath: "shot.png",
  createdAt: new Date("2026-01-01T00:00:00.000Z"),
  updatedAt: new Date("2026-01-01T00:00:00.000Z"),
};

function renderLinks(availableSuffixes: string[]) {
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string) => Promise.resolve(new Response(null, { status: availableSuffixes.some((suffix) => url.endsWith(suffix)) ? 200 : 404 }))),
  );
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RunArtifactLinks runId={RUN_ID} findings={[FINDING]} isFinished />
    </QueryClientProvider>,
  );
}

describe("finding changes and run artifacts", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows only the changed lines on the card", () => {
    render(<FindingChanges finding={FINDING} />);

    const changes = screen.getByRole("region", { name: "What changed" });
    expect(within(changes).getByText(/- - button "Save"/)).toBeInTheDocument();
    expect(within(changes).getByText(/\+ - button "Delete"/)).toBeInTheDocument();
    expect(within(changes).queryByText(/heading/)).not.toBeInTheDocument();
  });

  it("links the video, trace, Playwright export and screenshot", async () => {
    renderLinks(["/video", "/trace", "/playwright"]);

    expect(await screen.findByRole("link", { name: "Trace" })).toHaveAttribute("href", expect.stringContaining(`/runs/${RUN_ID}/trace`));
    expect(await screen.findByRole("link", { name: "Video" })).toBeInTheDocument();
    expect(await screen.findByRole("link", { name: "Playwright export" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Screenshot 1" })).toBeInTheDocument();
  });

  it("offers no link for an artifact the run does not have", async () => {
    renderLinks(["/video"]);

    expect(await screen.findByRole("link", { name: "Video" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Trace" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Playwright export" })).not.toBeInTheDocument();
  });
});
