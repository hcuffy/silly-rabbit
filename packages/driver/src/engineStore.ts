import type { EngineLoopOutput } from "@silly-rabbit/engine";
import type { Baseline, Finding } from "@silly-rabbit/shared";
import type { Db } from "mongodb";
import { applyEngineOutput, emptyLocalStore, loadLocalStore, saveLocalStore } from "./localStore.js";
import { BaselineRepo } from "./repos/baselineRepo.js";
import { FindingRepo } from "./repos/findingRepo.js";

export interface EngineStore {
  loadBaselines: (screenIds: string[]) => Promise<Baseline[]>;
  loadFindings: (screenIds: string[], origins: string[]) => Promise<Finding[]>;
  save: (output: EngineLoopOutput) => Promise<void>;
}

export function createLocalEngineStore(statePath: string): EngineStore {
  let loaded = emptyLocalStore();
  return {
    loadBaselines: async () => {
      loaded = await loadLocalStore(statePath);
      return loaded.baselines;
    },
    loadFindings: () => Promise.resolve(loaded.findings),
    save: (output) => saveLocalStore(statePath, applyEngineOutput(loaded, output)),
  };
}

export async function createSharedEngineStore(db: Db, statePath: string): Promise<EngineStore> {
  const baselineRepo = new BaselineRepo(db);
  const findingRepo = new FindingRepo(db);
  await findingRepo.ensureIndexes();
  const localStore = await loadLocalStore(statePath);
  const adopted = new Map<string, Baseline>();
  return {
    loadBaselines: async (screenIds) => {
      const shared = await baselineRepo.getByScreenIds(screenIds);
      const sharedIds = new Set(shared.map((baseline) => baseline.screenId));
      const localOnly = localStore.baselines.filter((baseline) => screenIds.includes(baseline.screenId) && !sharedIds.has(baseline.screenId));
      localOnly.forEach((baseline) => adopted.set(baseline.screenId, baseline));
      return [...shared, ...localOnly];
    },
    loadFindings: (screenIds, origins) => findingRepo.findForScreensAndAuditOrigins(screenIds, origins),
    save: async (output) => {
      const baselines = new Map([...adopted, ...output.baselines.map((baseline) => [baseline.screenId, baseline] as const)]);
      await Promise.all([...baselines.values()].map((baseline) => baselineRepo.upsert(baseline)));
      await Promise.all(output.findings.map((finding) => findingRepo.upsert(finding)));
    },
  };
}
