import type { CDPSession, Page } from "playwright";

export interface StepThumbnailOptions {
  maxCount: number;
}

const THUMBNAIL_MAX_WIDTH = 960;
const THUMBNAIL_QUALITY = 70;
const THUMBNAIL_TIMEOUT_MS = 3000;

async function captureViewportJpeg(session: CDPSession): Promise<Buffer> {
  const { cssVisualViewport } = await session.send("Page.getLayoutMetrics");
  const { pageX, pageY, clientWidth, clientHeight } = cssVisualViewport;
  const { data } = await session.send("Page.captureScreenshot", {
    format: "jpeg",
    quality: THUMBNAIL_QUALITY,
    clip: { x: pageX, y: pageY, width: clientWidth, height: clientHeight, scale: Math.min(1, THUMBNAIL_MAX_WIDTH / clientWidth) },
  });
  return Buffer.from(data, "base64");
}

export async function captureStepThumbnail(page: Page): Promise<Buffer | undefined> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), THUMBNAIL_TIMEOUT_MS);
  });
  const capture = async (): Promise<Buffer> => {
    const session = await page.context().newCDPSession(page);
    try {
      return await captureViewportJpeg(session);
    } finally {
      await session.detach().catch(() => {});
    }
  };
  try {
    return await Promise.race([capture().catch(() => undefined), timeout]);
  } finally {
    clearTimeout(timer);
  }
}
