import { ID_PATTERNS, NUMBER_TOKEN, TIME_PATTERNS, TRANSIENT_ROLES, VOLATILE_VALUE_PATTERNS } from "@silly-rabbit/engine";

function patternList(patterns: RegExp[]): string {
  return `[${patterns.map(String).join(", ")}]`;
}

export function maskPatternSource(): string {
  return `const timePatterns = ${patternList(TIME_PATTERNS)};
const idPatterns = ${patternList(ID_PATTERNS)};

function replacePatterns(text: string, patterns: RegExp[], token: string): string {
  return patterns.reduce((current, pattern) => current.replace(pattern, token), text);
}
`;
}

export function snapshotMaskSource(): string {
  return `${maskPatternSource()}
const volatileIdPatterns = [...idPatterns, ...${patternList(VOLATILE_VALUE_PATTERNS)}];
const numberToken = ${String(NUMBER_TOKEN)};
const transientRoles = new Set(${JSON.stringify([...TRANSIENT_ROLES])});

function canonicalNumber(raw: string): string {
  const parts = raw.split(/[.,]/);
  const last = parts[parts.length - 1] ?? "";
  if (parts.length > 1 && last.length <= 2) {
    return parts.slice(0, -1).join("") + "." + last;
  }
  return parts.join("");
}

function matchesWhole(text: string, patterns: RegExp[]): boolean {
  return patterns.some((pattern) => new RegExp("^(?:" + pattern.source + ")$", pattern.flags.replace("g", "")).test(text));
}

function maskName(name: string): string {
  const trimmed = name.trim();
  if (matchesWhole(trimmed, timePatterns)) {
    return "<TIME>";
  }
  if (matchesWhole(trimmed, volatileIdPatterns)) {
    return "<ID>";
  }
  const numbers: string[] = [];
  const words = replacePatterns(replacePatterns(trimmed, timePatterns, "<TIME>"), volatileIdPatterns, "<ID>").replace(numberToken, (match) => {
    numbers.push(canonicalNumber(match));
    return "";
  });
  const parts = [...(words.match(/<TIME>|<ID>/g) ?? []), ...numbers];
  if (words.replace(/<TIME>|<ID>/g, "").trim() || parts.length === 0) {
    parts.push("<TEXT>");
  }
  return parts.join(" ");
}

function parseNode(text: string): { role: string; name?: string; attributes: string } | undefined {
  const key = /^'((?:[^']|'')*)'(.*)$/.exec(text);
  const unquoted = key ? (key[1] ?? "").replaceAll("''", "'") + (key[2] ?? "") : text;
  const line = unquoted.endsWith(":") ? unquoted.slice(0, -1).trimEnd() : unquoted;
  const role = /^[^\\s:]+/.exec(line)?.[0];
  if (!role) {
    return undefined;
  }
  let rest = line.slice(role.length).trimStart();
  let name: string | undefined;
  const quoted = /^"((?:[^"\\\\]|\\\\.)*)"/.exec(rest);
  if (quoted) {
    name = quoted[1];
    rest = rest.slice(quoted[0].length);
  } else {
    const brackets = /^(?:\\[[^\\]]*\\]\\s*)*/.exec(rest)?.[0] ?? "";
    const leaf = /^:\\s*(.*)$/.exec(rest.slice(brackets.length))?.[1];
    if (leaf !== undefined) {
      name = /^"([^"]*)"$/.exec(leaf)?.[1] ?? leaf;
      rest = brackets;
    }
  }
  const attributes = new Map<string, string>();
  for (const [, content = ""] of rest.matchAll(/\\[([^\\]]*)\\]/g)) {
    const [key = "", ...value] = content.split("=");
    const joined = value.join("=").trim().replace(/^"(.*)"$/, "$1");
    attributes.set(key.trim(), value.length > 0 ? "=" + joined : "");
  }
  attributes.delete("box");
  return { role, name, attributes: [...attributes].map(([key, value]) => " [" + key + value + "]").join("") };
}

function maskSnapshot(snapshot: string): string {
  const ancestors: { indent: number; isTransient: boolean }[] = [];
  const lines: string[] = [];
  for (const line of snapshot.split("\\n")) {
    const match = /^(\\s*)-\\s+(.*)$/.exec(line);
    const node = match ? parseNode((match[2] ?? "").trimEnd()) : undefined;
    if (!node) {
      continue;
    }
    const indent = match?.[1]?.length ?? 0;
    while ((ancestors[ancestors.length - 1]?.indent ?? -1) >= indent) {
      ancestors.pop();
    }
    const isTransient = (ancestors[ancestors.length - 1]?.isTransient ?? false) || transientRoles.has(node.role);
    if (!isTransient) {
      const namePart = node.name === undefined ? "" : ' "' + maskName(node.name) + '"';
      lines.push("  ".repeat(ancestors.length) + "- " + node.role + namePart + node.attributes);
    }
    ancestors.push({ indent, isTransient });
  }
  return lines.map((line) => line.trimEnd()).join("\\n");
}
`;
}
