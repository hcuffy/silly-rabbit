import { sweepNavMapEntries } from "@silly-rabbit/explorer";
import type { NavMap, NavMapEntry } from "@silly-rabbit/shared";
import type { Page } from "playwright";
import type { NavMapRepo } from "./repos/navMapRepo.js";
import type { ActionDescriptor } from "@silly-rabbit/driver";

interface NavMapSweepAfterRunInput {
  page: Page;
  navMap: NavMap;
  navMapRepo: NavMapRepo;
  usedEntry: NavMapEntry | undefined;
  onBeforeNavigate: (url: string) => Promise<void> | void;
  onBeforeAction?: (action: ActionDescriptor) => Promise<void> | void;
}

export async function sweepAndPersistNavMap(input: NavMapSweepAfterRunInput): Promise<void> {
  const updated = await sweepNavMapEntries(input.page, input.navMap, {
    excludeEntry: input.usedEntry,
    onBeforeNavigate: input.onBeforeNavigate,
    onBeforeAction: input.onBeforeAction,
  });
  for (const entry of updated) {
    await input.navMapRepo.updateEntryVerification(input.navMap.baseUrl, entry.role, entry.label, {
      isStale: entry.isStale,
      lastVerifiedAt: entry.lastVerifiedAt,
      lastRelabeledAt: entry.lastRelabeledAt,
      pageStructure: entry.pageStructure,
    });
  }
}
