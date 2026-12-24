import { saveAuthProfileStorageState, startLoginCapture } from "@silly-rabbit/driver";
import { mkdtemp } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { describe, expect, it } from "vitest";
import { readAuthProfileStorageState, resolveAuthProfilePath } from "../authProfileStore.js";

const WRITE_PAGE = `<!doctype html><title>write</title><script>
  const request = indexedDB.open("auth", 1);
  request.onupgradeneeded = () => request.result.createObjectStore("tokens");
  request.onsuccess = () => {
    const transaction = request.result.transaction("tokens", "readwrite");
    transaction.objectStore("tokens").put("indexed-db-token", "session");
    transaction.oncomplete = () => { document.title = "written"; };
  };
</script>`;

const READ_SCRIPT = `new Promise((resolve) => {
  const request = indexedDB.open("auth");
  request.onsuccess = () => {
    const read = request.result.transaction("tokens").objectStore("tokens").get("session");
    read.onsuccess = () => resolve(read.result);
  };
})`;

const chromiumAvailable = await chromium.launch().then(
  async (browser) => {
    await browser.close();
    return true;
  },
  () => false,
);

describe.skipIf(!chromiumAvailable)("IndexedDB survives auth profile capture and restore (real chromium)", () => {
  it("restores the captured IndexedDB record into a fresh context", async () => {
    const server = createServer((request, response) => {
      response.writeHead(200, { "content-type": "text/html" });
      response.end(request.url === "/write" ? WRITE_PAGE : "<!doctype html><title>blank</title>");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
    const directory = await mkdtemp(join(tmpdir(), "silly-rabbit-indexeddb-"));

    const session = await startLoginCapture({ loginUrl: `http://${host}/write`, allowedDomains: [host], headless: true });
    try {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      const { storageState } = await session.snapshot();
      await saveAuthProfileStorageState(directory, "indexed", storageState);
    } finally {
      await session.close();
    }

    const browser = await chromium.launch();
    try {
      const storageState = await readAuthProfileStorageState(await resolveAuthProfilePath(directory, "indexed"));
      const context = await browser.newContext({ storageState });
      const page = await context.newPage();
      await page.goto(`http://${host}/blank`);
      const restored: unknown = await page.evaluate(READ_SCRIPT);

      expect(restored).toBe("indexed-db-token");
    } finally {
      await browser.close();
      server.closeAllConnections();
      server.close();
    }
  }, 30_000);
});
