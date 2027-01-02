export function normalizeText(text: string): string {
  return text.replaceAll(/\s+/g, " ").trim().toLowerCase();
}
