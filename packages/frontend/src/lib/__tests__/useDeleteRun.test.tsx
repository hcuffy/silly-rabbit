import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useDeleteRun } from "../queries.js";

describe("useDeleteRun", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("removes the deleted run's cached detail so it can never be refetched into a 404", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(new Response(JSON.stringify({ deletedFindings: 0 }), { status: 200 }))),
    );
    const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    queryClient.setQueryData(["runDetail", "run-1"], { id: "run-1" });
    queryClient.setQueryData(["runDetail", "run-2"], { id: "run-2" });
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
    const { result } = renderHook(() => useDeleteRun(), { wrapper });

    act(() => {
      result.current.mutate({ id: "run-1", charter: "smoke check" });
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(queryClient.getQueryData(["runDetail", "run-1"])).toBeUndefined();
    expect(queryClient.getQueryData(["runDetail", "run-2"])).toEqual({ id: "run-2" });
  });
});
