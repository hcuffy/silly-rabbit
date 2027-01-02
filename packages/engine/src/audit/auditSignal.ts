export type AuditCategory = "SECURITY" | "PERFORMANCE" | "ACCESSIBILITY";

export type AuditSeverity = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";

export interface AuditSignal {
  category: AuditCategory;
  rule: string;
  origin: string;
  severity: AuditSeverity;
  signature: string;
  summary: string;
  route?: string;
  elements?: string[];
}

export interface PageMetrics {
  ttfbMs?: number;
  fcpMs?: number;
  lcpMs?: number;
  cls?: number;
  domContentLoadedMs?: number;
  loadMs?: number;
}

export interface PagePerformanceSample extends PageMetrics {
  url: string;
  slowRequestCount: number;
  oversizedAssetCount: number;
  failedSubresourceCount: number;
}
