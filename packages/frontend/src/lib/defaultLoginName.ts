export function defaultLoginName(targetUrl: string): string {
  try {
    return new URL(targetUrl.trim()).hostname;
  } catch {
    return "";
  }
}
