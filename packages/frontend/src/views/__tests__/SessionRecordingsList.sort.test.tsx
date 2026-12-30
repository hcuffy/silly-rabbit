import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router";
import { SessionRecordingsList } from "../SessionRecordingsList.js";

function makeRecording(prefix: string, targetBaseUrl: string, recordedAt: string) {
  return { sessionId: `${prefix}-3b7d-4bad-9bdd-2b0d7b3dcb6d`, targetBaseUrl, recordedAt, steps: [] };
}

const RECORDINGS = [
  makeRecording("bbbbbbbb", "https://app10.example", "2026-02-01T00:00:00.000Z"),
  makeRecording("cccccccc", "https://app2.example", "2026-03-01T00:00:00.000Z"),
  makeRecording("aaaaaaaa", "https://app2.example", "2026-01-01T00:00:00.000Z"),
];

function renderList(recordings: unknown[]) {
  const fetchStub = vi.fn((input: RequestInfo | URL) => {
    const url = input instanceof Request ? input.url : input.toString();
    const body = url.includes("session-recordings") ? recordings : [];
    return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } }));
  });
  vi.stubGlobal("fetch", fetchStub);
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <SessionRecordingsList />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return fetchStub;
}

function shownIds(): (string | null)[] {
  return screen.getAllByRole("cell", { name: /^[a-z]{8}$/ }).map((cell) => cell.textContent);
}

describe("SessionRecordingsList — sorting", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows the newest first and re-sorts by age or target name without changing anything on the server", async () => {
    const user = userEvent.setup();
    const fetchStub = renderList(RECORDINGS);
    const sort = await screen.findByRole("combobox", { name: "Sort by" });
    expect(shownIds()).toEqual(["cccccccc", "bbbbbbbb", "aaaaaaaa"]);
    const requests = fetchStub.mock.calls.length;

    await user.selectOptions(sort, "oldest");
    expect(shownIds()).toEqual(["aaaaaaaa", "bbbbbbbb", "cccccccc"]);

    await user.selectOptions(sort, "name");
    expect(shownIds()).toEqual(["cccccccc", "aaaaaaaa", "bbbbbbbb"]);
    expect(fetchStub).toHaveBeenCalledTimes(requests);
  });

  it("explains how to make a first recording and offers no sorting while there is none", async () => {
    renderList([]);

    expect(await screen.findByText("No recorded sessions yet.")).toBeInTheDocument();
    expect(screen.getByText(/record-session --target/)).toBeInTheDocument();
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
  });
});
