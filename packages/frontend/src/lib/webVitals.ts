export type WebVitalMetric = "ttfb" | "fcp" | "lcp" | "cls";

export type WebVitalRating = "good" | "needs-improvement" | "poor";

interface WebVitalThresholds {
  good: number;
  needsImprovement: number;
}

const WEB_VITAL_THRESHOLDS: Record<WebVitalMetric, WebVitalThresholds> = {
  ttfb: { good: 800, needsImprovement: 1800 },
  fcp: { good: 1800, needsImprovement: 3000 },
  lcp: { good: 2500, needsImprovement: 4000 },
  cls: { good: 0.1, needsImprovement: 0.25 },
};

export const WEB_VITAL_RATING_LABELS: Record<WebVitalRating, string> = {
  good: "Good",
  "needs-improvement": "Needs improvement",
  poor: "Poor",
};

export function rateWebVital(metric: WebVitalMetric, value: number | undefined): WebVitalRating | undefined {
  if (value === undefined) {
    return undefined;
  }
  const thresholds = WEB_VITAL_THRESHOLDS[metric];
  if (value <= thresholds.good) {
    return "good";
  }
  return value <= thresholds.needsImprovement ? "needs-improvement" : "poor";
}
