import type { Browser, BrowserContext } from "playwright";
import { launchChromium } from "./launchChromium.js";
import { filterStorageStateToDomains, type BrowserStorageState } from "./storageStateStore.js";

export interface StartLoginCaptureOptions {
  loginUrl: string;
  allowedDomains: readonly string[];
  headless?: boolean;
}

export interface LoginCaptureSnapshot {
  storageState: BrowserStorageState;
  capturedFromOrigin: string;
  capturedFromUrl: string;
  looksSignedOut: boolean;
}

export interface LoginCaptureSession {
  closed: Promise<void>;
  snapshot: () => Promise<LoginCaptureSnapshot>;
  close: () => Promise<void>;
}

export class LoginCaptureLaunchError extends Error {
  constructor(cause: unknown) {
    super(
      "Could not open a browser window on the server. Check that Chromium is installed " +
        "(pnpm --filter driver exec playwright install chromium) and that the server " +
        "has a display, or add a storageState file to STORAGE_STATE_DIR instead. The server log has the underlying error.",
      { cause },
    );
    this.name = "LoginCaptureLaunchError";
  }
}

function looksSignedOut({ cookies, origins }: BrowserStorageState, originsAtLoad: string): boolean {
  const hasNoStorage = origins.every((origin) => origin.localStorage.length === 0 && !("indexedDB" in origin));
  return cookies.length === 0 && (hasNoStorage || JSON.stringify(origins) === originsAtLoad);
}

function currentUrl(context: BrowserContext, fallbackUrl: string): URL {
  for (const page of [...context.pages()].reverse()) {
    const url = new URL(page.url(), fallbackUrl);
    if (url.origin !== "null") {
      return url;
    }
  }
  return new URL(fallbackUrl);
}

async function closeBrowser(browser: Browser): Promise<void> {
  if (browser.isConnected()) {
    await browser.close();
  }
}

export async function startLoginCapture(options: StartLoginCaptureOptions): Promise<LoginCaptureSession> {
  const browser = await launchChromium({ headless: options.headless ?? false }).catch((error: unknown) => {
    console.error("[capture-login] browser launch failed:", error);
    throw new LoginCaptureLaunchError(error);
  });
  const closed = new Promise<void>((resolve) => browser.on("disconnected", () => resolve()));

  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(options.loginUrl);
    const readSession = async () => filterStorageStateToDomains(await context.storageState({ indexedDB: true }), options.allowedDomains);
    const originsAtLoad = JSON.stringify((await readSession()).origins);

    return {
      closed,
      snapshot: async () => {
        if (!browser.isConnected()) {
          throw new Error("the login window was closed before the login was captured");
        }
        const storageState = await readSession();
        const landedAt = currentUrl(context, options.loginUrl);
        return {
          storageState,
          capturedFromOrigin: landedAt.origin,
          capturedFromUrl: landedAt.toString(),
          looksSignedOut: looksSignedOut(storageState, originsAtLoad),
        };
      },
      close: () => closeBrowser(browser),
    };
  } catch (error) {
    await closeBrowser(browser);
    throw error;
  }
}
