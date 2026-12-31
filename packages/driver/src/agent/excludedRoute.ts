import type { ActionOutcome } from "@silly-rabbit/engine";
import type { BlockedActionRecord } from "@silly-rabbit/shared";
import type { Page } from "playwright";
import { settlePage } from "../settlePage.js";

interface ExcludedRouteKeeperOptions {
  page: Page;
  takeExcludedVisit: (() => boolean) | undefined;
}

export interface ExcludedRouteKeeper {
  trackOutcomes(outcomes: ActionOutcome[]): void;
  leaveLateLanding(): Promise<string | undefined>;
  readOnAllowedRoute<T>(read: () => Promise<T>): Promise<T>;
  takeBlockedActions(): BlockedActionRecord[];
  notice(): string | undefined;
  clearNotice(): void;
}

export const EXCLUDED_ROUTE_DETAIL = "blocked: route excluded by routes.exclude; returned to the previous page";

const RETURN_ATTEMPTS = 5;
const RETRY_DELAY_MS = 200;
const MAX_LATE_LANDINGS_PER_READ = 3;
const LATE_LANDING_NOTICE = "moved to a route excluded by routes.exclude; you were returned to the previous page";

async function returnTo(page: Page, url: string): Promise<void> {
  for (let attempt = 1; attempt < RETURN_ATTEMPTS; attempt++) {
    const arrived = await page.goto(url).then(
      () => true,
      () => false,
    );
    if (arrived) {
      return;
    }
    await page.waitForTimeout(RETRY_DELAY_MS);
  }
  await page.goto(url);
}

export async function leaveExcludedRoute(page: Page, returnUrl: string, takeExcludedVisit: (() => boolean) | undefined): Promise<boolean> {
  if (!takeExcludedVisit?.()) {
    return false;
  }
  await returnTo(page, returnUrl);
  takeExcludedVisit();
  return true;
}

export function createExcludedRouteKeeper({ page, takeExcludedVisit }: ExcludedRouteKeeperOptions): ExcludedRouteKeeper {
  let allowedUrl = page.url();
  let trackedOutcomes: ActionOutcome[] = [];
  let blockedActions: BlockedActionRecord[] = [];
  let notice: string | undefined;

  function blameLastAction(): string {
    const outcome = trackedOutcomes.findLast((candidate) => candidate.status === "ok");
    trackedOutcomes = [];
    if (!outcome) {
      return `Blocked: the page ${LATE_LANDING_NOTICE}.`;
    }
    outcome.status = "blocked";
    outcome.detail = EXCLUDED_ROUTE_DETAIL;
    blockedActions.push({ kind: outcome.kind, description: outcome.description, reason: EXCLUDED_ROUTE_DETAIL });
    return `Blocked: "${outcome.description}" ${LATE_LANDING_NOTICE}. Do not repeat it.`;
  }

  async function leaveLateLanding(): Promise<string | undefined> {
    if (!(await leaveExcludedRoute(page, allowedUrl, takeExcludedVisit))) {
      return undefined;
    }
    await settlePage(page);
    notice = blameLastAction();
    return notice;
  }

  return {
    leaveLateLanding,
    trackOutcomes(outcomes) {
      trackedOutcomes = outcomes;
      blockedActions.push(
        ...outcomes
          .filter((outcome) => outcome.status === "blocked")
          .map((outcome) => ({ kind: outcome.kind, description: outcome.description, reason: outcome.detail ?? "blocked" })),
      );
    },
    async readOnAllowedRoute(read) {
      for (let landing = 0; landing < MAX_LATE_LANDINGS_PER_READ; landing++) {
        await leaveLateLanding();
        const result = await read();
        if ((await leaveLateLanding()) === undefined) {
          allowedUrl = page.url();
          return result;
        }
      }
      throw new Error("the page keeps moving to a route excluded by routes.exclude");
    },
    takeBlockedActions() {
      const taken = blockedActions;
      blockedActions = [];
      return taken;
    },
    notice: () => notice,
    clearNotice() {
      notice = undefined;
    },
  };
}
