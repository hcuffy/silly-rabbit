interface IndentNode {
  line: string;
  indent: number;
  children: IndentNode[];
}

export interface SiblingCollapseResult {
  text: string;
  collapsedRowCount: number;
}

export const KEPT_SIBLING_ROWS = 3;
export const MIN_COLLAPSIBLE_RUN_LENGTH = 6;

function indentOf(line: string): number {
  return line.length - line.trimStart().length;
}

function parseIndentTree(text: string): IndentNode[] {
  const roots: IndentNode[] = [];
  const stack: IndentNode[] = [];
  for (const line of text.split("\n")) {
    if (line.trim().length === 0) {
      continue;
    }
    const node: IndentNode = { line, indent: indentOf(line), children: [] };
    while (stack.length > 0 && stack[stack.length - 1]!.indent >= node.indent) {
      stack.pop();
    }
    const parent = stack[stack.length - 1];
    (parent ? parent.children : roots).push(node);
    stack.push(node);
  }
  return roots;
}

function roleOf(line: string): string {
  return /^\s*-?\s*([^\s:"[]+)/.exec(line)?.[1] ?? "?";
}

const signatureCache = new WeakMap<IndentNode, string>();

function structuralSignature(node: IndentNode): string {
  const cached = signatureCache.get(node);
  if (cached !== undefined) {
    return cached;
  }
  const signature = `${roleOf(node.line)}(${node.children.map(structuralSignature).join(",")})`;
  signatureCache.set(node, signature);
  return signature;
}

function collapseSiblings(siblings: IndentNode[], state: { collapsedRowCount: number }, output: string[]): void {
  let index = 0;
  while (index < siblings.length) {
    const signature = structuralSignature(siblings[index]!);
    let runEnd = index + 1;
    while (runEnd < siblings.length && structuralSignature(siblings[runEnd]!) === signature) {
      runEnd++;
    }

    const runLength = runEnd - index;
    const keptCount = runLength >= MIN_COLLAPSIBLE_RUN_LENGTH ? KEPT_SIBLING_ROWS : runLength;
    for (const sibling of siblings.slice(index, index + keptCount)) {
      output.push(sibling.line);
      collapseSiblings(sibling.children, state, output);
    }
    if (keptCount < runLength) {
      const omittedCount = runLength - keptCount;
      const first = siblings[index]!;
      output.push(`${" ".repeat(first.indent)}- ...${omittedCount} more ${roleOf(first.line)}s`);
      state.collapsedRowCount += omittedCount;
    }
    index = runEnd;
  }
}

export function collapseSiblingRows(snapshot: string): SiblingCollapseResult {
  const state = { collapsedRowCount: 0 };
  const output: string[] = [];
  collapseSiblings(parseIndentTree(snapshot), state, output);
  return { text: output.join("\n"), collapsedRowCount: state.collapsedRowCount };
}
