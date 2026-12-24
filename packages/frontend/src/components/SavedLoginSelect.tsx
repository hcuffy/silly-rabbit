import { useAuthProfiles } from "../lib/authProfileQueries.js";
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
      {isEmpty && (
        <p className="field-note saved-login__empty">
          Save a Playwright storageState file, for example <code>work-login.json</code>, in <code>STORAGE_STATE_DIR</code> to see it here. A login
          captured with Capture Login on a target profile stays tied to that profile and is not listed.
        </p>
      )}
    </div>
  );
}
