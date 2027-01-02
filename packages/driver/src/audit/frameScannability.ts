import type { Frame } from "playwright";

async function isScriptBlockedBySandbox(frame: Frame): Promise<boolean> {
  for (let current = frame; current.parentFrame() !== null; current = current.parentFrame() as Frame) {
    const owner = await current.frameElement();
    const sandbox = await owner.getAttribute("sandbox");
    if (sandbox !== null && !sandbox.toLowerCase().split(/\s+/).includes("allow-scripts")) {
      return true;
    }
  }
  return false;
}

export async function canScanFrame(frame: Frame): Promise<boolean> {
  const hasNotLoaded = frame.url() === "";
  if (hasNotLoaded || !(await (await frame.frameElement()).isVisible())) {
    return false;
  }
  return !(await isScriptBlockedBySandbox(frame));
}
