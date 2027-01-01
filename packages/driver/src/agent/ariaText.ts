const NODE_LINE = /^[a-z]+(?: "((?:[^"\\]|\\.)*)")?(?: \[[^\]]*\])*(?::(?: (.*))?)?$/;

function normalize(text: string): string {
  return text.replaceAll(/\s+/g, " ").trim().toLowerCase();
}

function unquote(text: string): string {
  if (text.startsWith("'") && text.endsWith("'")) {
    return text.slice(1, -1).replaceAll("''", "'");
  }
  return text.startsWith('"') && text.endsWith('"') ? text.slice(1, -1).replaceAll(/\\(.)/g, "$1") : text;
}

function nodeTexts(line: string): string[] {
  const entry = line.trim().replace(/^- /, "");
  const wrapped = /^'((?:[^']|'')*)'(:.*)?$/.exec(entry);
  const node = wrapped ? `${(wrapped[1] ?? "").replaceAll("''", "'")}${wrapped[2] ?? ""}` : entry;
  const match = NODE_LINE.exec(node);
  if (!match) {
    return [];
  }
  const [, name, value] = match;
  return [name?.replaceAll(/\\(.)/g, "$1"), value === undefined ? undefined : unquote(value)].filter((text) => text !== undefined);
}

export function ariaShowsExactText(ariaText: string, expected: string): boolean {
  const wanted = normalize(expected);
  return ariaText.split("\n").some((line) => nodeTexts(line).some((text) => normalize(text) === wanted));
}
