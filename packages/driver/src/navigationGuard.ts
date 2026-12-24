import type { Browser, CDPSession, Page, Request } from "playwright";

export interface NavigationGuardOptions {
  isNavigationAllowed: (url: string) => { allowed: true } | { allowed: false; reason: string };
}

function isTopLevelNavigation(request: Request): boolean {
  if (!request.isNavigationRequest()) {
    return false;
  }
  try {
    return request.frame().parentFrame() === null;
  } catch {
    return true;
  }
}

async function readBrowserContextId(page: Page): Promise<string | undefined> {
  const session = await page.context().newCDPSession(page);
  const { targetInfo } = await session.send("Target.getTargetInfo");
  await session.detach();
  return targetInfo.browserContextId;
}

async function isTopLevelFrameOf(session: CDPSession, browserContextId: string | undefined, frameId: string): Promise<boolean> {
  const { targetInfos } = await session.send("Target.getTargets");
  return targetInfos.some((target) => target.type === "page" && target.targetId === frameId && target.browserContextId === browserContextId);
}

async function guardEveryDocumentRequest(browser: Browser, page: Page, options: NavigationGuardOptions): Promise<void> {
  const browserContextId = await readBrowserContextId(page);
  const session = await browser.newBrowserCDPSession();
  page.context().once("close", () => void session.detach().catch(() => undefined));
  session.on("Fetch.requestPaused", ({ requestId, request, frameId }) => {
    const decide = async (): Promise<void> => {
      const blocked = (await isTopLevelFrameOf(session, browserContextId, frameId)) && !options.isNavigationAllowed(request.url).allowed;
      if (blocked) {
        await session.send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" });
      } else {
        await session.send("Fetch.continueRequest", { requestId });
      }
    };
    void decide().catch(() => session.send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" }).catch(() => undefined));
  });
  await session.send("Fetch.enable", { patterns: [{ urlPattern: "*", resourceType: "Document" }] });
}

export async function installNavigationGuard(page: Page, options: NavigationGuardOptions): Promise<void> {
  const context = page.context();
  const browser = context.browser();
  if (!browser) {
    throw new Error("installNavigationGuard needs a browser-backed context to intercept redirects");
  }

  const guardRoute: Parameters<Page["route"]>[1] = async (route) => {
    const request = route.request();
    if (isTopLevelNavigation(request) && !options.isNavigationAllowed(request.url()).allowed) {
      await route.abort("blockedbyclient");
      return;
    }
    await route.fallback();
  };
  await guardEveryDocumentRequest(browser, page, options);
  await context.route("**/*", guardRoute);
  await page.route("**/*", guardRoute);
}
