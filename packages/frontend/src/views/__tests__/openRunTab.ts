import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

export async function openRunTab(name: "Findings" | "Replay" | "Details"): Promise<void> {
  await userEvent.click(await screen.findByRole("tab", { name }));
}
