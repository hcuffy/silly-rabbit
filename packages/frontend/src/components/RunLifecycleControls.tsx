import type { Run } from "@silly-rabbit/shared";
import { isTerminalStatus, useCancelRun, useDeleteRun } from "../lib/queries.js";

interface RunLifecycleControlsProps {
  run: Pick<Run, "id" | "charter" | "status">;
  onDeleted: () => void;
}

export function RunLifecycleControls({ run, onDeleted }: RunLifecycleControlsProps) {
  const cancelMutation = useCancelRun();
  const deleteMutation = useDeleteRun();
  const error = cancelMutation.error ?? deleteMutation.error;

  function handleDelete(): void {
    if (!window.confirm("Delete this run, its findings and its recording? This cannot be undone.")) {
      return;
    }
    deleteMutation.mutate(run, { onSuccess: onDeleted });
  }

  return (
    <div className="run-controls">
      {!isTerminalStatus(run.status) && (
        <button type="button" className="button button--secondary" disabled={cancelMutation.isPending} onClick={() => cancelMutation.mutate(run)}>
          {cancelMutation.isPending ? "Stopping…" : "Stop run"}
        </button>
      )}
      {isTerminalStatus(run.status) && (
        <button type="button" className="button button--destructive" disabled={deleteMutation.isPending} onClick={handleDelete}>
          {deleteMutation.isPending ? "Deleting…" : "Delete run"}
        </button>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error.message}
        </p>
      )}
    </div>
  );
}
