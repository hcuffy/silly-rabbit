export interface BoundedPayload {
  text: string;
  truncated: boolean;
  originalCharacters: number;
  keptCharacters: number;
}

function buildTruncationNotice(keptCharacters: number, originalCharacters: number, maxCharacters: number): string {
  return (
    `\n[TRUNCATED: kept the first ${keptCharacters} of ${originalCharacters} characters ` +
    `(payload ceiling ${maxCharacters}); the remainder was omitted.]`
  );
}

export function boundPayload(text: string, maxCharacters: number): BoundedPayload {
  const originalCharacters = text.length;
  if (originalCharacters <= maxCharacters) {
    return { text, truncated: false, originalCharacters, keptCharacters: originalCharacters };
  }

  const worstCaseNotice = buildTruncationNotice(maxCharacters, originalCharacters, maxCharacters);
  const contentBudget = maxCharacters - worstCaseNotice.length;
  if (contentBudget <= 0) {
    return { text: text.slice(0, maxCharacters), truncated: true, originalCharacters, keptCharacters: maxCharacters };
  }

  const lastLineBreak = text.lastIndexOf("\n", contentBudget);
  const keptCharacters = lastLineBreak > 0 ? lastLineBreak : contentBudget;
  const notice = buildTruncationNotice(keptCharacters, originalCharacters, maxCharacters);
  return { text: text.slice(0, keptCharacters) + notice, truncated: true, originalCharacters, keptCharacters };
}
