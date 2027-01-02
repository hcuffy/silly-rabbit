import type { NavMapRepo } from "./repos/navMapRepo.js";

interface NavMapEntryKey {
  role: Parameters<NavMapRepo["updateEntryVerification"]>[1];
  label: string;
}

export function buildNavMapCallbacks(navMapRepo: NavMapRepo | undefined, baseUrl: string) {
  if (!navMapRepo) {
    return {};
  }
  return {
    onNavMapEntryVerified: (entry: NavMapEntryKey) =>
      navMapRepo.updateEntryVerification(baseUrl, entry.role, entry.label, { isStale: false, lastVerifiedAt: new Date() }),
    onNavMapEntryStale: (entry: NavMapEntryKey) => navMapRepo.updateEntryVerification(baseUrl, entry.role, entry.label, { isStale: true }),
    onNavMapEntryRelabeled: (entry: NavMapEntryKey, newLabel: string) =>
      navMapRepo.updateEntryVerification(baseUrl, entry.role, entry.label, {
        isStale: false,
        label: newLabel,
        lastVerifiedAt: new Date(),
        lastRelabeledAt: new Date(),
      }),
  };
}
