import type { Browser } from "playwright";

export async function stopExploration(browser: Browser | undefined): Promise<void> {
  if (!browser) {
    return;
  }
  const contexts = browser.contexts();
  if (contexts.length === 0) {
    await browser.close();
    return;
  }
  await Promise.allSettled(contexts.map((context) => context.close()));
}
