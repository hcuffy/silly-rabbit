import type { BrowserContext } from "playwright";
import { MOCK_BASE_URL } from "./constants.js";
import { renderHomeHtml, renderLocationDetailHtml, renderLocationsListHtml, type MockSeed, type MockVariant } from "./pages.js";

const LIST_PATH = "/fleet/auth/platform/locations";
const DETAIL_PATH = /^\/fleet\/auth\/platform\/locations\/\d+$/;

const SECURE_MOCK_HEADERS: Record<string, string> = {
  "content-security-policy": "default-src 'self'; frame-ancestors 'none'",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
};

const HOME_URL_PATTERN = new RegExp(`^${MOCK_BASE_URL.replaceAll(".", String.raw`\.`)}/?$`);

export async function installMockTarget(context: BrowserContext, variant: MockVariant, seed: MockSeed): Promise<void> {
  await context.route(HOME_URL_PATTERN, async (route) => {
    await route.fulfill({ contentType: "text/html", headers: SECURE_MOCK_HEADERS, body: renderHomeHtml() });
  });

  await context.route(`**${LIST_PATH}**`, async (route) => {
    const pathname = new URL(route.request().url()).pathname;

    if (pathname === LIST_PATH) {
      await route.fulfill({ contentType: "text/html", headers: SECURE_MOCK_HEADERS, body: renderLocationsListHtml(variant, seed) });
      return;
    }

    if (DETAIL_PATH.test(pathname)) {
      await route.fulfill({ contentType: "text/html", headers: SECURE_MOCK_HEADERS, body: renderLocationDetailHtml(seed) });
      return;
    }

    await route.fulfill({ status: 404, contentType: "text/plain", body: "not found" });
  });
}
