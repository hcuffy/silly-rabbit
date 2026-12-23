import type { LlmUsageEntry, LlmUsageSummary, ProviderId, RoutingPreference } from "@silly-rabbit/shared";
import { sumUsageTokens } from "@silly-rabbit/shared";

export interface RecordedUsage {
  providerId: ProviderId;
  model: string;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

export class UsageLedger {
  private readonly entries = new Map<string, LlmUsageEntry>();

  record(usage: RecordedUsage): void {
    const key = `${usage.providerId}:${usage.model}`;
    const existing = this.entries.get(key);
    this.entries.set(key, {
      providerId: usage.providerId,
      model: usage.model,
      calls: (existing?.calls ?? 0) + 1,
      inputTokens: (existing?.inputTokens ?? 0) + usage.inputTokens,
      outputTokens: (existing?.outputTokens ?? 0) + usage.outputTokens,
      costUsd: (existing?.costUsd ?? 0) + usage.costUsd,
    });
  }

  summary(routing: RoutingPreference): LlmUsageSummary {
    const entries = [...this.entries.values()];
    return { routing, entries, ...sumUsageTokens(entries) };
  }
}
