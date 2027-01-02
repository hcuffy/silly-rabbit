import { diffLines } from "diff";

interface EvidenceDiffProperties {
  before: string;
  after: string;
  maxChangedLines?: number;
}

interface DiffLine {
  text: string;
  added: boolean;
  removed: boolean;
}

function splitIntoLines(value: string): string[] {
  const lines = value.split("\n");
  if (lines[lines.length - 1] === "") {
    lines.pop();
  }
  return lines;
}

function lineClassName(line: DiffLine): string {
  if (line.added) {
    return "evidence-diff__line evidence-diff__line--added";
  }
  if (line.removed) {
    return "evidence-diff__line evidence-diff__line--removed";
  }
  return "evidence-diff__line";
}

function linePrefix(line: DiffLine): string {
  if (line.added) {
    return "+ ";
  }
  if (line.removed) {
    return "- ";
  }
  return "  ";
}

function toDiffLines(before: string, after: string): DiffLine[] {
  return diffLines(before, after).flatMap((part) =>
    splitIntoLines(part.value).map((text) => ({ text, added: part.added ?? false, removed: part.removed ?? false })),
  );
}

export function hasChangedLines(before: string, after: string): boolean {
  return toDiffLines(before, after).some((line) => line.added || line.removed);
}

export function EvidenceDiff({ before, after, maxChangedLines }: EvidenceDiffProperties) {
  const allLines = toDiffLines(before, after);
  const changed = maxChangedLines === undefined ? allLines : allLines.filter((line) => line.added || line.removed);
  const lines = changed.slice(0, maxChangedLines);
  const hiddenCount = changed.length - lines.length;

  return (
    <pre className="evidence-diff">
      {lines.map((line, index) => (
        <div key={index} className={lineClassName(line)}>
          {linePrefix(line)}
          {line.text}
        </div>
      ))}
      {hiddenCount > 0 && <div className="evidence-diff__line">{hiddenCount} more changed lines in Evidence</div>}
    </pre>
  );
}
