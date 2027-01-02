export const REDACTED = "[redacted]";

const SENSITIVE_TERM =
  "(?:pass(?:word|wort|code|phrase)|kennwort|zugangscode|secret|token|api[ _-]?key|\\bpin\\b|\\bcvv\\b|\\bcvc\\b|\\botp\\b|" +
  "(?:verification|recovery|security|one[- ]time) code)";
const SENSITIVE_FIELD = new RegExp(SENSITIVE_TERM, "i");
const SENSITIVE_LABEL = new RegExp(`${SENSITIVE_TERM}s?\\s*:?$`, "i");
const MAX_LABEL_WORDS = 4;

const FIELD_ROLES = new Set(["textbox", "searchbox", "spinbutton", "combobox", "group"]);
const LABEL_ROLES = new Set(["term", "cell", "rowheader", "paragraph", "text", "generic"]);
const VALUE_ROLES = new Set(["definition", "cell", "paragraph", "text", "generic", "code"]);
const ROW_CELL_ROLES = new Set(["cell", "rowheader", "gridcell"]);

const NODE_LINE = /^(\s*)- (.*)$/;
const KEY_AND_VALUE = /^([^\s:"[]+)(?: "((?:[^"\\]|\\.)*)")?((?: \[[^\]]*\])*)(?::(?: (.*))?)?$/;

interface SnapshotNode {
  line: string;
  indent: string;
  role: string;
  name?: string;
  value?: string;
  children: SnapshotNode[];
}

function unquote(text: string): string {
  return /^".*"$/.test(text) ? text.slice(1, -1) : text;
}

function parseLine(line: string): SnapshotNode {
  const [, indent = "", content = ""] = NODE_LINE.exec(line) ?? [];
  const key = content.replace(/^'(.*)'(:.*)?$/, (_match, inner: string, rest: string | undefined) => `${inner.replaceAll("''", "'")}${rest ?? ""}`);
  const [, role = "", name, , value] = KEY_AND_VALUE.exec(key) ?? [];
  return { line, indent, role, name, value: value ? unquote(value) : undefined, children: [] };
}

function parseTree(text: string): SnapshotNode[] {
  const roots: SnapshotNode[] = [];
  const stack: SnapshotNode[] = [];
  for (const line of text.split("\n")) {
    const node = parseLine(line);
    while (stack.length > 0 && stack[stack.length - 1]!.indent.length >= node.indent.length) {
      stack.pop();
    }
    (stack[stack.length - 1]?.children ?? roots).push(node);
    stack.push(node);
  }
  return roots;
}

function isSensitiveLabel(node: SnapshotNode): boolean {
  const label = (node.name ?? node.value ?? "").trim();
  return SENSITIVE_LABEL.test(label) && label.split(/\s+/).length <= MAX_LABEL_WORDS;
}

function redactNode(node: SnapshotNode): void {
  if (node.role.startsWith("/")) {
    return;
  }
  if (node.name !== undefined || node.value !== undefined || node.children.length === 0) {
    node.line = `${node.indent}- ${node.role}: ${REDACTED}`;
    node.name = undefined;
    node.value = undefined;
  }
  node.children.forEach(redactNode);
}

function redactFieldContents(node: SnapshotNode): void {
  if (node.value !== undefined) {
    const header = node.name === undefined ? node.role : `${node.role} "${node.name}"`;
    node.line = `${node.indent}- ${header}: ${REDACTED}`;
  }
  node.children.forEach(redactNode);
}

function redactRow(row: SnapshotNode): void {
  const cells = row.children.filter((child) => ROW_CELL_ROLES.has(child.role));
  const label = cells.find(isSensitiveLabel);
  if (!label) {
    return;
  }
  row.line = `${row.indent}- row "${label.name ?? label.value} ${REDACTED}":`;
  cells.filter((cell) => cell !== label).forEach(redactNode);
}

const TABLE_ROLES = new Set(["table", "grid", "treegrid"]);

function collectRows(node: SnapshotNode): SnapshotNode[] {
  return node.children.flatMap((child) => (child.role === "row" ? [child] : TABLE_ROLES.has(child.role) ? [] : collectRows(child)));
}

function cellsOf(row: SnapshotNode): SnapshotNode[] {
  return row.children.filter((child) => ROW_CELL_ROLES.has(child.role) || child.role === "columnheader");
}

function redactSensitiveColumns(table: SnapshotNode): void {
  const rows = collectRows(table);
  const sensitiveColumns = new Set(
    rows.flatMap((row) => cellsOf(row).flatMap((cell, index) => (cell.role === "columnheader" && isSensitiveLabel(cell) ? [index] : []))),
  );
  if (sensitiveColumns.size === 0) {
    return;
  }
  for (const row of rows) {
    const cells = cellsOf(row).filter((cell, index) => sensitiveColumns.has(index) && cell.role !== "columnheader");
    if (cells.length > 0) {
      row.line = `${row.indent}- row "${REDACTED}":`;
      cells.forEach(redactNode);
    }
  }
}

function redactSiblings(siblings: SnapshotNode[]): void {
  siblings.forEach((node, index) => {
    if (FIELD_ROLES.has(node.role) && SENSITIVE_FIELD.test(node.name ?? "")) {
      redactFieldContents(node);
      return;
    }
    const next = siblings[index + 1];
    if (next && LABEL_ROLES.has(node.role) && VALUE_ROLES.has(next.role) && isSensitiveLabel(node)) {
      redactNode(next);
    }
    if (TABLE_ROLES.has(node.role)) {
      redactSensitiveColumns(node);
    }
    if (node.role === "row") {
      redactRow(node);
    }
    redactSiblings(node.children);
  });
}

function serialize(nodes: SnapshotNode[]): string[] {
  return nodes.flatMap((node) => [node.line, ...serialize(node.children)]);
}

export function redactSensitiveNodes(snapshot: string): string {
  const roots = parseTree(snapshot);
  redactSiblings(roots);
  return serialize(roots).join("\n");
}
