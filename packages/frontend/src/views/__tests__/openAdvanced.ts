import { fireEvent, screen } from "@testing-library/react";

export function openAdvanced(mode?: string): void {
  fireEvent.click(screen.getByRole("button", { name: "Advanced options" }));
  if (mode) {
    fireEvent.change(screen.getByLabelText("Run mode"), { target: { value: mode } });
  }
}
