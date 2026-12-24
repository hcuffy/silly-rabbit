import type { AppMap, AppMapScreen } from "@silly-rabbit/shared";
import { randomUUID } from "node:crypto";
import type { AppMapRepo } from "./repos/appMapRepo.js";
import type { ScreenInfo } from "./runArtifacts.js";

export async function persistAppMap(screens: ScreenInfo[], baseUrl: string, appMapRepo: AppMapRepo): Promise<void> {
  const existing = await appMapRepo.get();
  const knownScreenIds = new Set((existing?.screens ?? []).map((screen) => screen.screenId));
  const now = new Date();

  const discovered: AppMapScreen[] = [];
  for (const screen of screens.filter((candidate) => !candidate.observation.loadFailed)) {
    if (knownScreenIds.has(screen.screenId)) {
      continue;
    }
    knownScreenIds.add(screen.screenId);
    discovered.push({
      screenId: screen.screenId,
      normalizedUrl: screen.normalizedUrl,
      headingAnchor: screen.headingAnchor,
      discoveredAt: now,
    });
  }

  if (!existing && discovered.length === 0) {
    return;
  }

  const appMap: AppMap = {
    id: existing?.id ?? randomUUID(),
    baseUrl,
    screens: [...(existing?.screens ?? []), ...discovered],
  };
  await appMapRepo.upsert(appMap);
}
