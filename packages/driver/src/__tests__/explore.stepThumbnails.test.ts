import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { explore } from "../explore.js";
import { launchChromium } from "../launchChromium.js";

function readJpegSize(image: Buffer): { width: number; height: number } {
  let offset = 2;
  while (offset < image.length) {
    const marker = image.readUInt16BE(offset);
    if (marker >= 0xffc0 && marker <= 0xffc2) {
      return { height: image.readUInt16BE(offset + 5), width: image.readUInt16BE(offset + 7) };
    }
    offset += 2 + image.readUInt16BE(offset + 2);
  }
  throw new Error("no frame header");
}

describe("explore — step thumbnails", () => {
  let browser: Browser;
  let server: Server;
  let baseUrl: string;

  beforeAll(async () => {
    browser = await launchChromium();
    server = createServer((_request, response) => {
      response
        .writeHead(200, { "content-type": "text/html" })
        .end(`<!doctype html><html><head><title>t</title></head><body><h1>Page</h1></body></html>`);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await browser.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  async function collectThumbnails(maxCount: number | undefined): Promise<(Buffer | undefined)[]> {
    const thumbnails: (Buffer | undefined)[] = [];
    await explore({
      charter: "smoke check",
      mode: "smoke",
      routes: { include: ["/a", "/b"], exclude: [] },
      baseUrl,
      browser,
      ...(maxCount === undefined ? {} : { stepThumbnails: { maxCount } }),
      onObservation: (_observation, _index, context) => void thumbnails.push(context.thumbnail),
    });
    return thumbnails;
  }

  it("captures a 960px-wide JPEG per step, up to the per-run count cap", async () => {
    const thumbnails = await collectThumbnails(2);

    expect(thumbnails.length).toBeGreaterThan(2);
    expect(thumbnails.filter((thumbnail) => thumbnail !== undefined)).toHaveLength(2);
    expect(readJpegSize(thumbnails[0]!)).toEqual({ width: 960, height: 540 });
  });

  it("captures nothing unless asked", async () => {
    const thumbnails = await collectThumbnails(undefined);

    expect(thumbnails.every((thumbnail) => thumbnail === undefined)).toBe(true);
  });
});
