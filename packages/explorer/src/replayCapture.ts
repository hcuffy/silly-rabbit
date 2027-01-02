import { attachCapture, type CaptureHandle } from "@silly-rabbit/driver";
import type { Page } from "playwright";

const captureByPage = new WeakMap<Page, CaptureHandle>();

export function captureFor(page: Page, identity?: string): CaptureHandle {
  const existing = captureByPage.get(page);
  if (existing) {
    return existing;
  }
  const handle = attachCapture(page, undefined, identity);
  captureByPage.set(page, handle);
  return handle;
}
