import type { Finding } from "@silly-rabbit/shared";
import { EvidenceDiff, hasChangedLines } from "./EvidenceDiff.js";

const MAX_CHANGED_LINES = 12;

interface SnapshotPair {
  before: string;
  after: string;
}

function findChangedPair({ evidence }: Finding): SnapshotPair | undefined {
  const candidates = [
    { before: evidence.ariaSnapshotBefore, after: evidence.ariaSnapshot },
    { before: evidence.structureSnapshotBefore, after: evidence.structureSnapshot },
  ];
  return candidates.find((pair): pair is SnapshotPair => Boolean(pair.before && pair.after && hasChangedLines(pair.before, pair.after)));
}

export function FindingChanges({ finding }: { finding: Finding }) {
  const pair = findChangedPair(finding);
  if (!pair) {
    return null;
  }

  return (
    <section className="finding-card__changes" aria-label="What changed">
      <h4>What changed</h4>
      <EvidenceDiff before={pair.before} after={pair.after} maxChangedLines={MAX_CHANGED_LINES} />
    </section>
  );
}
