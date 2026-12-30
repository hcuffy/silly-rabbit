import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RunId } from "../RunId.js";

const FULL_ID = "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d";

describe("RunId", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows the first 8 characters, with the full id available via the title attribute", () => {
    render(<RunId id={FULL_ID} />);
    expect(screen.getByText("9b1deb4d")).toBeInTheDocument();
    expect(screen.getByText("9b1deb4d").closest(".run-id")).toHaveAttribute("title", FULL_ID);
  });

  it("copies the full id to the clipboard on click", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });

    render(<RunId id={FULL_ID} />);
    await userEvent.click(screen.getByRole("button", { name: /copy full run id/i }));

    expect(writeText).toHaveBeenCalledWith(FULL_ID);
  });

  it("shows transient 'Copied!' feedback after a successful copy, then reverts to 'Copy' (live-review fix)", async () => {
    vi.useFakeTimers();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });

    render(<RunId id={FULL_ID} />);
    const button = screen.getByRole("button", { name: /copy full run id/i });
    expect(button).toHaveTextContent("Copy");

    await act(async () => {
      fireEvent.click(button);
      await Promise.resolve();
    });
    expect(button).toHaveTextContent("Copied!");

    act(() => {
      vi.advanceTimersByTime(1500);
    });
    expect(button).toHaveTextContent("Copy");
  });

  it.each([
    ["rejects", { writeText: () => Promise.reject(new Error("denied")) }],
    ["is unavailable", undefined],
  ])("offers the full id for manual selection when the clipboard %s", async (_label, clipboard) => {
    const user = userEvent.setup();
    Object.defineProperty(navigator, "clipboard", { value: clipboard, configurable: true });
    render(<RunId id={FULL_ID} />);

    await user.click(screen.getByRole("button", { name: /copy full run id/i }));

    expect(screen.getByRole("alert")).toHaveTextContent("Copying failed");
    expect(screen.getByRole("button", { name: /copy full run id/i })).toHaveTextContent(/^Copy$/);
    const field = screen.getByRole<HTMLInputElement>("textbox", { name: "Full run ID" });
    expect(field).toHaveValue(FULL_ID);
    expect(field).toHaveAttribute("readonly");
    expect(field).toHaveFocus();
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, FULL_ID.length]);
  });

  it("does not trigger the surrounding row when the manual field is clicked", async () => {
    const user = userEvent.setup();
    Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
    const onRowClick = vi.fn();
    render(
      <div onClick={onRowClick}>
        <RunId id={FULL_ID} />
      </div>,
    );

    await user.click(screen.getByRole("button", { name: /copy full run id/i }));
    await user.click(screen.getByRole("textbox", { name: "Full run ID" }));

    expect(onRowClick).not.toHaveBeenCalled();
  });

  it("clears the failure message once a later copy succeeds", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockRejectedValueOnce(new Error("denied")).mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    render(<RunId id={FULL_ID} />);
    const button = screen.getByRole("button", { name: /copy full run id/i });

    await user.click(button);
    await user.click(button);

    expect(button).toHaveTextContent("Copied!");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
