const ONE_CENT_USD = 0.01;

export function formatCostUsd(costUsd: number): string {
  if (costUsd === 0) {
    return "$0.00";
  }
  if (costUsd < ONE_CENT_USD) {
    return "<$0.01";
  }
  return `$${costUsd.toFixed(2)}`;
}
