import type { Frame, Page } from "playwright";

export async function readPasswordValues(page: Page, frames: readonly Frame[] = page.frames()): Promise<string[]> {
  const perFrame = await Promise.all(
    frames.map((frame) =>
      frame
        .locator('input[type="password" i]')
        .evaluateAll((elements) => elements.map((element) => (element as HTMLInputElement).value))
        .catch(() => []),
    ),
  );
  return perFrame.flat().filter((value) => value.length > 0);
}
