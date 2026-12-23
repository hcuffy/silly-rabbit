type DiffMarker = " " | "-" | "+";

interface DiffEntry {
  marker: DiffMarker;
  text: string;
}

interface EditSearchResult {
  snapshots: Int32Array[];
  distance: number;
}

export interface AriaDiff {
  text: string;
  addedLines: number;
  removedLines: number;
  identical: boolean;
}

const MAX_EDIT_DISTANCE = 1000;
const NEIGHBOR_CONTEXT_LINES = 1;

function splitLines(text: string): string[] {
  if (text.length === 0) {
    return [];
  }
  const lines = text.split("\n");
  if (lines[lines.length - 1] === "") {
    lines.pop();
  }
  return lines;
}

function replaceEntirely(baselineLines: string[], currentLines: string[]): DiffEntry[] {
  return [...baselineLines.map((text): DiffEntry => ({ marker: "-", text })), ...currentLines.map((text): DiffEntry => ({ marker: "+", text }))];
}

function findShortestEditSnapshots(baselineLines: string[], currentLines: string[]): EditSearchResult | undefined {
  const baselineLength = baselineLines.length;
  const currentLength = currentLines.length;
  const maxDistance = Math.min(baselineLength + currentLength, MAX_EDIT_DISTANCE);
  const offset = maxDistance;
  const furthest = new Int32Array(2 * maxDistance + 2);
  const snapshots: Int32Array[] = [];

  for (let distance = 0; distance <= maxDistance; distance++) {
    snapshots.push(furthest.slice());
    for (let diagonal = -distance; diagonal <= distance; diagonal += 2) {
      const movesDown = diagonal === -distance || (diagonal !== distance && furthest[offset + diagonal - 1]! < furthest[offset + diagonal + 1]!);
      let baselineIndex = movesDown ? furthest[offset + diagonal + 1]! : furthest[offset + diagonal - 1]! + 1;
      let currentIndex = baselineIndex - diagonal;
      while (baselineIndex < baselineLength && currentIndex < currentLength && baselineLines[baselineIndex] === currentLines[currentIndex]) {
        baselineIndex++;
        currentIndex++;
      }
      furthest[offset + diagonal] = baselineIndex;
      if (baselineIndex >= baselineLength && currentIndex >= currentLength) {
        return { snapshots, distance };
      }
    }
  }
  return undefined;
}

function backtrackEditScript(baselineLines: string[], currentLines: string[], search: EditSearchResult): DiffEntry[] {
  const offset = Math.min(baselineLines.length + currentLines.length, MAX_EDIT_DISTANCE);
  const reversed: DiffEntry[] = [];
  let baselineIndex = baselineLines.length;
  let currentIndex = currentLines.length;

  for (let distance = search.distance; distance > 0; distance--) {
    const previous = search.snapshots[distance]!;
    const diagonal = baselineIndex - currentIndex;
    const cameFromAbove = diagonal === -distance || (diagonal !== distance && previous[offset + diagonal - 1]! < previous[offset + diagonal + 1]!);
    const previousDiagonal = cameFromAbove ? diagonal + 1 : diagonal - 1;
    const previousBaselineIndex = previous[offset + previousDiagonal]!;
    const previousCurrentIndex = previousBaselineIndex - previousDiagonal;

    while (baselineIndex > previousBaselineIndex && currentIndex > previousCurrentIndex) {
      reversed.push({ marker: " ", text: baselineLines[baselineIndex - 1]! });
      baselineIndex--;
      currentIndex--;
    }
    if (baselineIndex === previousBaselineIndex) {
      reversed.push({ marker: "+", text: currentLines[previousCurrentIndex]! });
    } else {
      reversed.push({ marker: "-", text: baselineLines[previousBaselineIndex]! });
    }
    baselineIndex = previousBaselineIndex;
    currentIndex = previousCurrentIndex;
  }
  while (baselineIndex > 0 && currentIndex > 0) {
    reversed.push({ marker: " ", text: baselineLines[baselineIndex - 1]! });
    baselineIndex--;
    currentIndex--;
  }
  return reversed.reverse();
}

function diffLines(baselineLines: string[], currentLines: string[]): DiffEntry[] {
  let prefixLength = 0;
  while (prefixLength < baselineLines.length && prefixLength < currentLines.length && baselineLines[prefixLength] === currentLines[prefixLength]) {
    prefixLength++;
  }
  let suffixLength = 0;
  while (
    suffixLength < baselineLines.length - prefixLength &&
    suffixLength < currentLines.length - prefixLength &&
    baselineLines[baselineLines.length - 1 - suffixLength] === currentLines[currentLines.length - 1 - suffixLength]
  ) {
    suffixLength++;
  }

  const baselineMiddle = baselineLines.slice(prefixLength, baselineLines.length - suffixLength);
  const currentMiddle = currentLines.slice(prefixLength, currentLines.length - suffixLength);
  const search = findShortestEditSnapshots(baselineMiddle, currentMiddle);
  const middle = search ? backtrackEditScript(baselineMiddle, currentMiddle, search) : replaceEntirely(baselineMiddle, currentMiddle);

  return [
    ...baselineLines.slice(0, prefixLength).map((text): DiffEntry => ({ marker: " ", text })),
    ...middle,
    ...baselineLines.slice(baselineLines.length - suffixLength).map((text): DiffEntry => ({ marker: " ", text })),
  ];
}

function indentOf(text: string): number {
  return text.length - text.trimStart().length;
}

interface AncestorEntry {
  index: number;
  indent: number;
}

function pushAncestor(stack: AncestorEntry[], index: number, indent: number): void {
  while (stack.length > 0 && stack[stack.length - 1]!.indent >= indent) {
    stack.pop();
  }
  stack.push({ index, indent });
}

function selectVisibleEntries(entries: DiffEntry[]): boolean[] {
  const visible = entries.map(() => false);
  const baselineAncestors: AncestorEntry[] = [];
  const currentAncestors: AncestorEntry[] = [];

  for (const [index, entry] of entries.entries()) {
    const indent = indentOf(entry.text);
    const ancestors = entry.marker === "+" ? currentAncestors : baselineAncestors;

    if (entry.marker !== " ") {
      while (ancestors.length > 0 && ancestors[ancestors.length - 1]!.indent >= indent) {
        ancestors.pop();
      }
      for (const ancestor of ancestors) {
        visible[ancestor.index] = true;
      }
      for (let neighbor = index - NEIGHBOR_CONTEXT_LINES; neighbor <= index + NEIGHBOR_CONTEXT_LINES; neighbor++) {
        if (neighbor >= 0 && neighbor < entries.length) {
          visible[neighbor] = true;
        }
      }
    }

    if (entry.marker !== "+") {
      pushAncestor(baselineAncestors, index, indent);
    }
    if (entry.marker !== "-") {
      pushAncestor(currentAncestors, index, indent);
    }
  }
  return visible;
}

function renderVisibleEntries(entries: DiffEntry[], visible: boolean[]): string {
  const rendered: string[] = [];
  let omittedLines = 0;
  for (const [index, entry] of entries.entries()) {
    if (visible[index]) {
      if (omittedLines > 0) {
        rendered.push(`@@ ${omittedLines} unchanged line${omittedLines === 1 ? "" : "s"} omitted @@`);
        omittedLines = 0;
      }
      rendered.push(`${entry.marker}${entry.text}`);
    } else {
      omittedLines++;
    }
  }
  if (omittedLines > 0) {
    rendered.push(`@@ ${omittedLines} unchanged line${omittedLines === 1 ? "" : "s"} omitted @@`);
  }
  return rendered.join("\n");
}

export function buildAriaDiff(baselineSnapshot: string, currentSnapshot: string): AriaDiff {
  const entries = diffLines(splitLines(baselineSnapshot), splitLines(currentSnapshot));
  const addedLines = entries.filter((entry) => entry.marker === "+").length;
  const removedLines = entries.filter((entry) => entry.marker === "-").length;
  if (addedLines === 0 && removedLines === 0) {
    return { text: "", addedLines, removedLines, identical: true };
  }
  return { text: renderVisibleEntries(entries, selectVisibleEntries(entries)), addedLines, removedLines, identical: false };
}
