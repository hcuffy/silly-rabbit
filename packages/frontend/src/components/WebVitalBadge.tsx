import { rateWebVital, WEB_VITAL_RATING_LABELS, type WebVitalMetric } from "../lib/webVitals.js";

interface WebVitalBadgeProps {
  metric: WebVitalMetric;
  value: number | undefined;
}

export function WebVitalBadge({ metric, value }: WebVitalBadgeProps) {
  const rating = rateWebVital(metric, value);
  if (rating === undefined) {
    return null;
  }
  return <span className={`vital-badge vital-badge--${rating}`}>{WEB_VITAL_RATING_LABELS[rating]}</span>;
}
