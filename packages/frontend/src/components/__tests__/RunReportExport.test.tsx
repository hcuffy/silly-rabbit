import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RunReportExport } from "../RunReportExport.js";

const RUN_ID = "6f1c2b9e-1111-4222-8333-444455556666";

function renderExport() {
  const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <RunReportExport runId={RUN_ID} />
    </QueryClientProvider>,
  );
}

describe("RunReportExport", () => {
  const createObjectURL = vi.fn(() => "blob:report");
  const revokeObjectURL = vi.fn();
  const downloads: string[] = [];

  beforeEach(() => {
    Object.assign(URL, { createObjectURL, revokeObjectURL });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      downloads.push(this.download);
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    downloads.length = 0;
    createObjectURL.mockClear();
    revokeObjectURL.mockClear();
  });

  it.each([
    { button: "Export Markdown", format: "markdown", fileName: `silly-rabbit-run-${RUN_ID}.md` },
    { button: "Export JSON", format: "json", fileName: `silly-rabbit-run-${RUN_ID}.json` },
    { button: "Export JUnit XML", format: "junit", fileName: `silly-rabbit-run-${RUN_ID}.xml` },
    { button: "Download HTML", format: "html", fileName: `silly-rabbit-run-${RUN_ID}.html` },
  ])("$button downloads the $format report through the authenticated api", async ({ button, format, fileName }) => {
    const fetchMock = vi.fn(() => Promise.resolve(new Response("# report", { status: 200 })));
    vi.stubGlobal("fetch", fetchMock);
    renderExport();

    await userEvent.click(screen.getByRole("button", { name: button }));

    await waitFor(() => expect(downloads).toEqual([fileName]));
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain(`/runs/${RUN_ID}/report?format=${format}`);
    expect(init.credentials).toBe("include");
    expect(revokeObjectURL).not.toHaveBeenCalled();
    await waitFor(() => expect(revokeObjectURL).toHaveBeenCalledWith("blob:report"), { timeout: 3000 });
  });

  it("shows the server error and downloads nothing when the export fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(new Response(JSON.stringify({ error: "run not found" }), { status: 404 }))),
    );
    renderExport();

    await userEvent.click(screen.getByRole("button", { name: "Export JSON" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("run not found");
    expect(downloads).toEqual([]);
  });
});
