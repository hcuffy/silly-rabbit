import type { AriaNode } from "./types.js";

const NODE_LINE = /^([a-z]+)(?: "((?:[^"\\]|\\.)*)")?((?: \[[^\]]*\])*)(?::(?: (.*))?)?$/;

function unescape(text: string): string {
  return text.replaceAll(/\\(.)/g, "$1");
}

function unquote(text: string): string {
  if (text.startsWith("'") && text.endsWith("'")) {
    return text.slice(1, -1).replaceAll("''", "'");
  }
  return text.startsWith('"') && text.endsWith('"') ? unescape(text.slice(1, -1)) : text;
}

function parseNode(entry: string): AriaNode | undefined {
  const wrapped = /^'((?:[^']|'')*)'(:.*)?$/.exec(entry);
  const line = wrapped ? `${(wrapped[1] ?? "").replaceAll("''", "'")}${wrapped[2] ?? ""}` : entry;
  const match = NODE_LINE.exec(line);
  if (!match) {
    return undefined;
  }
  const [, role = "", name, attributes = "", value] = match;
  return {
    role,
    name: name === undefined ? undefined : unescape(name),
    value: value === undefined ? undefined : unquote(value),
    selected: attributes.includes("[selected]"),
    children: [],
  };
}

export function parseAriaTree(ariaText: string): AriaNode[] {
  const roots: AriaNode[] = [];
  const open: Array<{ indent: number; node: AriaNode }> = [];
  for (const line of ariaText.split("\n")) {
    const indent = line.length - line.trimStart().length;
    const node = parseNode(line.trim().replace(/^- /, ""));
    if (!node) {
      continue;
    }
    while ((open.at(-1)?.indent ?? -1) >= indent) {
      open.pop();
    }
    (open.at(-1)?.node.children ?? roots).push(node);
    open.push({ indent, node });
  }
  return roots;
}
