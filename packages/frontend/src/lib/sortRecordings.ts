import type { SessionRecording } from "@silly-rabbit/shared";
import dayjs from "dayjs";

export const RECORDING_SORTS = ["newest", "oldest", "name"] as const;

export type RecordingSort = (typeof RECORDING_SORTS)[number];

export const RECORDING_SORT_LABELS: Record<RecordingSort, string> = {
  newest: "Newest first",
  oldest: "Oldest first",
  name: "Name (target URL)",
};

type SortableRecording = Pick<SessionRecording, "sessionId" | "targetBaseUrl" | "recordedAt">;

function compareByAge(left: SortableRecording, right: SortableRecording): number {
  return dayjs(left.recordedAt).valueOf() - dayjs(right.recordedAt).valueOf() || left.sessionId.localeCompare(right.sessionId);
}

const COMPARATORS: Record<RecordingSort, (left: SortableRecording, right: SortableRecording) => number> = {
  newest: (left, right) => compareByAge(right, left),
  oldest: compareByAge,
  name: (left, right) => left.targetBaseUrl.localeCompare(right.targetBaseUrl, undefined, { numeric: true }) || compareByAge(right, left),
};

export function sortRecordings<Recording extends SortableRecording>(recordings: readonly Recording[], sort: RecordingSort): Recording[] {
  return recordings.toSorted(COMPARATORS[sort]);
}
