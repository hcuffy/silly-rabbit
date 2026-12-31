import { launchChromium } from "@silly-rabbit/driver";
import { runJourney } from "./journey.js";
import { startFixtureShop } from "./shop.js";
import { MUTATIONS, SCREENS, type EvaluationReport, type JourneyResult, type Mutation, type ScenarioExpectation } from "./types.js";

export const EXPECTATIONS: Record<Mutation, ScenarioExpectation> = {
  none: { changedScreens: [] },
  "reordered-data": { changedScreens: ["products"] },
  "renamed-button": { stoppedAt: "add to cart", changedScreens: [] },
  "moved-button": { changedScreens: ["checkout"] },
  "removed-target": { stoppedAt: "place order", changedScreens: ["checkout"] },
};

export function compareJourney(mutation: Mutation, baseline: JourneyResult, observed: JourneyResult) {
  const changedScreens = SCREENS.filter(
    (screen) => observed.fingerprints[screen] !== undefined && observed.fingerprints[screen] !== baseline.fingerprints[screen],
  );
  const expected = EXPECTATIONS[mutation];
  const asExpected = observed.stoppedAt === expected.stoppedAt && changedScreens.join() === expected.changedScreens.join();
  return {
    mutation,
    journey: observed.stoppedAt === undefined ? ("completed" as const) : ("stopped" as const),
    ...(observed.stoppedAt === undefined ? {} : { stoppedAt: observed.stoppedAt }),
    changedScreens,
    asExpected,
  };
}

export async function evaluateFixtureShop(): Promise<EvaluationReport> {
  const shop = await startFixtureShop();
  const browser = await launchChromium();
  try {
    const baseline = await runJourney(browser, shop.url);
    const scenarios: EvaluationReport["scenarios"] = [];
    for (const mutation of MUTATIONS) {
      shop.setMutation(mutation);
      scenarios.push(compareJourney(mutation, baseline, await runJourney(browser, shop.url)));
    }
    return { schemaVersion: 1, passed: baseline.stoppedAt === undefined && scenarios.every((scenario) => scenario.asExpected), scenarios };
  } finally {
    await browser.close();
    await shop.close();
  }
}
