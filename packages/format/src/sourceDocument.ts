import { isMap, isNode, isScalar, LineCounter, parseDocument, visit, type Document } from "yaml";
import type { FormatError } from "./errors.js";

export type PathSegment = string | number;

export interface SourceLocation {
  line: number;
  column: number;
}

export interface SourceDocument {
  file: string;
  document: Document.Parsed;
  lineCounter: LineCounter;
  text: string;
}

export interface OpenedSourceDocument {
  source: SourceDocument;
  errors: FormatError[];
}

const POSITION_SUFFIX = / at line \d+, column \d+:?[\s\S]*$/;

export function openSourceDocument(file: string, source: string): OpenedSourceDocument {
  const lineCounter = new LineCounter();
  const document = parseDocument(source, { lineCounter, uniqueKeys: true, logLevel: "error" });
  const errors: FormatError[] = document.errors.map((error) => {
    const position = error.linePos?.[0] ?? { line: 1, col: 1 };
    return { file, line: position.line, column: position.col, message: error.message.replace(POSITION_SUFFIX, "") };
  });
  if (errors.length === 0 && document.contents === null) {
    errors.push({ file, line: 1, column: 1, message: "file is empty" });
  }
  return { source: { file, document, lineCounter, text: source }, errors };
}

export type DocumentData = { ok: true; data: unknown } | { ok: false; error: FormatError };

function locationOfUnresolvedAlias(source: SourceDocument): SourceLocation {
  let location: SourceLocation = { line: 1, column: 1 };
  visit(source.document, {
    Alias(_key, alias) {
      if (alias.resolve(source.document) !== undefined) {
        return undefined;
      }
      location = locationOfOffset(source, alias.range?.[0] ?? 0);
      return visit.BREAK;
    },
  });
  return location;
}

export function documentToData(source: SourceDocument): DocumentData {
  try {
    return { ok: true, data: source.document.toJS() };
  } catch (error) {
    const message = error instanceof Error ? error.message : "could not read the document";
    return { ok: false, error: { file: source.file, ...locationOfUnresolvedAlias(source), message } };
  }
}

export function locationOfOffset(source: SourceDocument, offset: number): SourceLocation {
  const position = source.lineCounter.linePos(offset);
  return { line: position.line, column: position.col };
}

function findKeyOffset(node: unknown, keyName: string): number | undefined {
  if (!isMap(node)) {
    return undefined;
  }
  const pair = node.items.find((candidate) => isScalar(candidate.key) && candidate.key.value === keyName);
  return pair && isNode(pair.key) ? pair.key.range?.[0] : undefined;
}

export function locatePath(source: SourceDocument, path: readonly PathSegment[], keyName?: string): SourceLocation {
  for (let length = path.length; length >= 0; length -= 1) {
    const prefix = path.slice(0, length);
    const node: unknown = length === 0 ? source.document.contents : source.document.getIn(prefix, true);
    if (length === path.length && keyName !== undefined) {
      const keyOffset = findKeyOffset(node, keyName);
      if (keyOffset !== undefined) {
        return locationOfOffset(source, keyOffset);
      }
    }
    if (isNode(node) && node.range) {
      return locationOfOffset(source, node.range[0]);
    }
  }
  return { line: 1, column: 1 };
}
