import type { Page, Request } from "playwright";

export const LOAD_SETTLE_TIMEOUT_MS = 10_000;
export const NETWORK_SETTLE_TIMEOUT_MS = 5_000;
export const RENDER_SETTLE_TIMEOUT_MS = 5_000;
export const RENDER_QUIET_MS = 500;

const EVALUATE_RETRY_MS = 50;
const RENDERING_RESOURCE_TYPES = new Set(["document", "script", "stylesheet", "fetch", "xhr"]);

interface RequestActivity {
  pending: Set<Request>;
  lastRequestSettledAt: number;
}

const activityByPage = new WeakMap<Page, RequestActivity>();

export function trackRequestActivity(page: Page): RequestActivity {
  const existing = activityByPage.get(page);
  if (existing) {
    return existing;
  }
  const activity: RequestActivity = { pending: new Set(), lastRequestSettledAt: 0 };
  function settleRequest(request: Request): void {
    if (activity.pending.delete(request)) {
      activity.lastRequestSettledAt = performance.now();
    }
  }
  page.on("request", (request) => {
    if (RENDERING_RESOURCE_TYPES.has(request.resourceType())) {
      activity.pending.add(request);
    }
  });
  page.on("requestfinished", settleRequest);
  page.on("requestfailed", settleRequest);
  activityByPage.set(page, activity);
  return activity;
}

function domQuietScript(quietMs: number, budgetMs: number): string {
  return `new Promise((resolve) => {
    let quietTimer;
    const finish = () => {
      observer.disconnect();
      clearTimeout(quietTimer);
      clearTimeout(budgetTimer);
      resolve();
    };
    const restartQuietTimer = () => {
      clearTimeout(quietTimer);
      quietTimer = setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(finish)), ${quietMs});
    };
    const observer = new MutationObserver(restartQuietTimer);
    const budgetTimer = setTimeout(finish, ${budgetMs});
    observer.observe(document, { subtree: true, childList: true, characterData: true });
    restartQuietTimer();
  })`;
}

async function waitForRenderSettled(page: Page): Promise<void> {
  const activity = trackRequestActivity(page);
  const deadline = performance.now() + RENDER_SETTLE_TIMEOUT_MS;
  while (!page.isClosed() && performance.now() < deadline) {
    try {
      await page.evaluate(domQuietScript(RENDER_QUIET_MS, deadline - performance.now()));
    } catch {
      await new Promise((resolve) => setTimeout(resolve, EVALUATE_RETRY_MS));
      continue;
    }
    if (activity.pending.size === 0 && performance.now() - activity.lastRequestSettledAt >= RENDER_QUIET_MS) {
      return;
    }
  }
}

export async function settlePage(page: Page): Promise<void> {
  trackRequestActivity(page);
  await page.waitForLoadState("load", { timeout: LOAD_SETTLE_TIMEOUT_MS }).catch(() => undefined);
  await page.waitForLoadState("networkidle", { timeout: NETWORK_SETTLE_TIMEOUT_MS }).catch(() => undefined);
  await waitForRenderSettled(page);
}
