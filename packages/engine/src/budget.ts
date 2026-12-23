export type BudgetLimit = "maxLlmCalls" | "maxUsdPerRun";

export interface BudgetCaps {
  maxLlmCalls?: number;
  maxUsdPerRun?: number;
}

export class BudgetExhaustedError extends Error {
  readonly limit: BudgetLimit;
  readonly llmCallsUsed: number;
  readonly costUsd: number;

  constructor(limit: BudgetLimit, llmCallsUsed: number, costUsd: number) {
    super(
      limit === "maxLlmCalls"
        ? `LLM call cap reached (${llmCallsUsed} calls used); no further LLM calls will be made this run.`
        : `LLM spend cap reached ($${costUsd.toFixed(4)} spent); no further LLM calls will be made this run.`,
    );
    this.name = "BudgetExhaustedError";
    this.limit = limit;
    this.llmCallsUsed = llmCallsUsed;
    this.costUsd = costUsd;
  }
}

export class BudgetTracker {
  llmCallsUsed = 0;
  costUsd = 0;

  constructor(
    private readonly maxLlmCalls: number,
    private readonly maxUsdPerRun: number,
  ) {}

  static fromCaps(caps: BudgetCaps = {}): BudgetTracker {
    return new BudgetTracker(caps.maxLlmCalls ?? Infinity, caps.maxUsdPerRun ?? Infinity);
  }

  exhaustedLimit(): BudgetLimit | undefined {
    if (this.llmCallsUsed >= this.maxLlmCalls) {
      return "maxLlmCalls";
    }
    if (this.costUsd >= this.maxUsdPerRun) {
      return "maxUsdPerRun";
    }
    return undefined;
  }

  exhausted(): boolean {
    return this.exhaustedLimit() !== undefined;
  }

  assertAvailable(): void {
    const limit = this.exhaustedLimit();
    if (limit) {
      throw new BudgetExhaustedError(limit, this.llmCallsUsed, this.costUsd);
    }
  }

  record(llmCallsUsed: number, costUsd: number): void {
    this.llmCallsUsed += llmCallsUsed;
    this.costUsd += costUsd;
  }
}
