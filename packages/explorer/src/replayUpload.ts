import type { SessionRecordingStep } from "@silly-rabbit/shared";
import type { Locator } from "playwright";

export async function uploadPlaceholderFiles(locator: Locator, step: SessionRecordingStep): Promise<void> {
  const files = (step.values ?? []).map((name, index) => ({
    name,
    mimeType: step.mimeTypes?.[index] || "application/octet-stream",
    buffer: Buffer.alloc(0),
  }));
  await locator.setInputFiles(files);
}
