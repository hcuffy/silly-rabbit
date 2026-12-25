import { useAuthProfiles, useDeleteAuthProfile } from "../lib/authProfileQueries.js";
import { FieldHint } from "./FieldHint.js";

export const NO_SAVED_LOGIN = "";

interface SavedLoginSelectProps {
  id: string;
  value: string;
  onChange: (name: string) => void;
}

export function SavedLoginSelect({ id, value, onChange }: SavedLoginSelectProps) {
  const authProfilesQuery = useAuthProfiles();
  const names = authProfilesQuery.data?.names ?? [];
  const isEmpty = authProfilesQuery.isSuccess && names.length === 0;
  const deleteMutation = useDeleteAuthProfile();

  function handleDelete(): void {
    if (window.confirm(`Delete the saved login “${value}”? This cannot be undone.`)) {
      deleteMutation.mutate(value, { onSuccess: () => onChange(NO_SAVED_LOGIN) });
    }
  }

  return (
    <div className="saved-login">
      <div className="field-label">
        <label htmlFor={id}>Saved login</label>
        <FieldHint text="A browser login saved on this machine, for testing pages behind a sign-in. Only its name is shown." />
      </div>
      <select id={id} value={value} disabled={isEmpty} onChange={(event) => onChange(event.target.value)}>
        <option value={NO_SAVED_LOGIN}>{isEmpty ? "— no saved logins yet —" : "— no saved login —"}</option>
        {names.map((name) => (
          <option key={name} value={name}>
            {name}
          </option>
        ))}
      </select>
      {value !== NO_SAVED_LOGIN && (
        <button type="button" className="button button--destructive button--small" disabled={deleteMutation.isPending} onClick={handleDelete}>
          Delete saved login
        </button>
      )}
      {deleteMutation.isError && (
        <p className="form-error" role="alert">
          {deleteMutation.error.message}
        </p>
      )}
      {isEmpty && (
        <p className="field-note saved-login__empty">
          Use Capture new login to sign in once and save it here, or add a storageState file such as <code>work-login.json</code> to{" "}
          <code>STORAGE_STATE_DIR</code>.
        </p>
      )}
    </div>
  );
}
