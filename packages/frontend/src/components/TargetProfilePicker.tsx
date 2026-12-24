import { useTargetProfilesList } from "../lib/queries.js";
import { LoginCapturePanel } from "./LoginCapturePanel.js";

interface TargetProfilePickerProps {
  value: string;
  onChange: (profileId: string) => void;
}

export function TargetProfilePicker({ value, onChange }: TargetProfilePickerProps) {
  const { data: profiles } = useTargetProfilesList();
  const selected = profiles?.find((profile) => profile.id === value);

  return (
    <>
      <div className="field-label">
        <label htmlFor="profileId">Target profile</label>
      </div>
      <select id="profileId" value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="">— enter a target URL manually —</option>
        {(profiles ?? []).map((profile) => (
          <option key={profile.id} value={profile.id}>
            {profile.name} ({profile.baseUrl})
          </option>
        ))}
      </select>
      {selected && <LoginCapturePanel key={selected.id} profileId={selected.id} />}
    </>
  );
}
