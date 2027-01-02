export interface AriaNode {
  role: string;
  name?: string;
  value?: string;
  attrs: Record<string, string | boolean>;
  children: AriaNode[];
}

interface StackEntry {
  indent: number;
  node: AriaNode;
}

function parseAttributes(rest: string): Record<string, string | boolean> {
  const attributes: Record<string, string | boolean> = {};
  const bracketPattern = /\[([^\]]*)\]/g;
  let match: RegExpExecArray | null;
  while ((match = bracketPattern.exec(rest)) !== null) {
    const content = match[1] ?? "";
    const eq = content.indexOf("=");
    if (eq === -1) {
      attributes[content.trim()] = true;
    } else {
      const key = content.slice(0, eq).trim();
      const rawValue = content.slice(eq + 1).trim();
      attributes[key] = rawValue.replace(/^"(.*)"$/, "$1");
    }
  }
  return attributes;
}

const YAML_QUOTED_KEY = /^'((?:[^']|'')*)'(.*)$/;
const DOUBLE_QUOTED = /^"((?:[^"\\]|\\.)*)"/;
const ATTRIBUTE_BLOCK = /^(?:\s*\[[^\]]*\])*/;
const ESCAPE_SEQUENCE = /\\(x[0-9a-fA-F]{2}|u[0-9a-fA-F]{4}|.)/g;
const NAMED_ESCAPES: Record<string, string> = { b: "\b", f: "\f", n: "\n", r: "\r", t: "\t" };

function decodeEscapes(text: string): string {
  return text.replace(ESCAPE_SEQUENCE, (_match, escape: string) =>
    escape.length > 1 ? String.fromCharCode(Number.parseInt(escape.slice(1), 16)) : (NAMED_ESCAPES[escape] ?? escape),
  );
}

function decodeScalar(text: string): string {
  const quoted = DOUBLE_QUOTED.exec(text);
  return quoted?.[0] === text ? decodeEscapes(quoted[1] ?? "") : text;
}

function unquoteKey(content: string): string {
  const quoted = YAML_QUOTED_KEY.exec(content);
  return quoted ? `${(quoted[1] ?? "").replaceAll("''", "'")}${quoted[2] ?? ""}` : content;
}

function parseLine(line: string): { indent: number; node: AriaNode } | undefined {
  const indentMatch = /^(\s*)-\s+(.*)$/.exec(line);
  if (!indentMatch) {
    return undefined;
  }
  const indent = indentMatch[1]?.length ?? 0;
  let rest = unquoteKey((indentMatch[2] ?? "").trimEnd());

  const roleMatch = /^([^\s:]+)/.exec(rest);
  if (!roleMatch) {
    return undefined;
  }
  const role = roleMatch[1] ?? "";
  rest = rest.slice(roleMatch[0].length).trimStart();

  const nameMatch = DOUBLE_QUOTED.exec(rest);
  rest = rest.slice(nameMatch?.[0].length ?? 0).trimStart();
  const attributeBlock = ATTRIBUTE_BLOCK.exec(rest)?.[0] ?? "";
  const inline = /^:\s*(.+)$/.exec(rest.slice(attributeBlock.length).trimStart())?.[1];
  const text = inline === undefined ? undefined : decodeScalar(inline);
  const name = nameMatch ? decodeEscapes(nameMatch[1] ?? "") : text;
  const value = nameMatch && text !== undefined ? { value: text } : {};

  return { indent, node: { role, name, ...value, attrs: parseAttributes(attributeBlock), children: [] } };
}

export function parseAriaSnapshot(raw: string): AriaNode {
  const root: AriaNode = { role: "root", attrs: {}, children: [] };
  const stack: StackEntry[] = [{ indent: -1, node: root }];

  for (const line of raw.split("\n")) {
    if (line.trim().length === 0) {
      continue;
    }
    const parsed = parseLine(line);
    if (!parsed) {
      continue;
    }
    const { indent, node } = parsed;

    while (stack.length > 0 && (stack[stack.length - 1]?.indent ?? -1) >= indent) {
      stack.pop();
    }
    const parent = stack[stack.length - 1]?.node ?? root;
    parent.children.push(node);
    stack.push({ indent, node });
  }

  return root;
}

export function mapAriaTree(node: AriaNode, function_: (name: string) => string): AriaNode {
  return {
    role: node.role,
    name: node.name !== undefined ? function_(node.name) : undefined,
    attrs: node.attrs,
    children: node.children.map((child) => mapAriaTree(child, function_)),
  };
}

export function filterAriaTree(node: AriaNode, predicate: (node: AriaNode) => boolean): AriaNode {
  return {
    role: node.role,
    name: node.name,
    ...(node.value === undefined ? {} : { value: node.value }),
    attrs: node.attrs,
    children: node.children.filter(predicate).map((child) => filterAriaTree(child, predicate)),
  };
}

export function expandInlineValues(node: AriaNode): AriaNode {
  const inline: AriaNode[] = node.value === undefined ? [] : [{ role: "text", name: node.value, attrs: {}, children: [] }];
  return {
    role: node.role,
    name: node.name,
    attrs: node.attrs,
    children: [...inline, ...node.children.map(expandInlineValues)],
  };
}

export function findFirstNode(node: AriaNode, predicate: (node: AriaNode) => boolean): AriaNode | undefined {
  for (const child of node.children) {
    if (predicate(child)) {
      return child;
    }
    const found = findFirstNode(child, predicate);
    if (found) {
      return found;
    }
  }
  return undefined;
}

export function findAllNodes(node: AriaNode, predicate: (node: AriaNode) => boolean): AriaNode[] {
  return node.children.flatMap((child) => [...(predicate(child) ? [child] : []), ...findAllNodes(child, predicate)]);
}

function serializeAttributes(attributes: Record<string, string | boolean>): string {
  const keys = Object.keys(attributes).filter((key) => key !== "box");
  return keys
    .map((key) => {
      const value = attributes[key];
      if (value === true) {
        return ` [${key}]`;
      }
      return ` [${key}=${String(value)}]`;
    })
    .join("");
}

export function serializeAriaNode(node: AriaNode, depth = 0): string {
  const lines: string[] = [];
  for (const child of node.children) {
    const indent = "  ".repeat(depth);
    const namePart = child.name !== undefined ? ` ${JSON.stringify(child.name)}` : "";
    const attributesPart = serializeAttributes(child.attrs);
    lines.push(`${indent}- ${child.role}${namePart}${attributesPart}`);
    if (child.children.length > 0) {
      lines.push(serializeAriaNode(child, depth + 1));
    }
  }
  return lines.join("\n");
}
