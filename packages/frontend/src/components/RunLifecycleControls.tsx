import type { Run } from "@silly-rabbit/shared";
import type { LifecycleTarget } from "../lib/runLifecycleApiClient.js";
import { isTerminalStatus, useCancelRun, useDeleteRun } from "../lib/queries.js";

interface RunLifecycleControlsProps {
  run: LifecycleTarget & Pick<Run, "status">;
  deleteConfirmation?: string;
  onDeleted: () => void;
}

const DEFAULT_DELETE_CONFIRMATION = "Delete this run, its findings and its recording? This cannot be undone.";

export function RunLifecycleControls({ run, onDeleted, deleteConfirmation = DEFAULT_DELETE_CONFIRMATION }: RunLifecycleControlsProps) {
  const cancelMutation = useCancelRun();
  const deleteMutation = useDeleteRun();
  const error = cancelMutation.error ?? deleteMutation.error;

  function handleDelete(): void {
    if (!window.confirm(deleteConfirmation)) {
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
