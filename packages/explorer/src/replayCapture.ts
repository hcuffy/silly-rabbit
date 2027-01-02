import { attachAccessibilityAudit, attachCapture, type CaptureHandle } from "@silly-rabbit/driver";
import type { Page } from "playwright";

export interface CaptureOptions {
  accessibilityEnabled?: boolean;
  identity?: string;
}

const captureByPage = new WeakMap<Page, CaptureHandle>();

export function captureFor(page: Page, options: CaptureOptions): CaptureHandle {
  const existing = captureByPage.get(page);
  if (existing) {
    return existing;
  }
  const { accessibilityEnabled, identity } = options;
  const handle = attachCapture(page, accessibilityEnabled ? attachAccessibilityAudit(page) : undefined, identity);
  captureByPage.set(page, handle);
  return handle;
}
