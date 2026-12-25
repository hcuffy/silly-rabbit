import { CycleSelect } from "../components/CycleSelect.js";
import { ExplorerFields } from "../components/ExplorerFields.js";
import { GoalField } from "../components/GoalField.js";
import { RoutingSelect } from "../components/RoutingSelect.js";
import { TargetProfilePicker } from "../components/TargetProfilePicker.js";
import { LAUNCH_MODE_LABELS } from "../lib/advancedOverrides.js";
import { resolveRecordVideo, type LaunchDraft, type LaunchMode } from "../lib/launchDraft.js";
import type { LaunchFieldKey } from "../lib/launchRequest.js";

interface AdvancedOptionsProps {
  draft: LaunchDraft;
  update: (patch: Partial<LaunchDraft>) => void;
  invalidFields: ReadonlySet<LaunchFieldKey>;
  noProviderReady: boolean;
}

function describeIgnoredGoal(draft: LaunchDraft, noProviderReady: boolean): string | undefined {
  if (draft.mode !== "auto" || draft.pillars.includes("features")) {
    return undefined;
  }
  return noProviderReady ? "A goal needs an AI provider." : "Turn on Features to let an AI agent work toward a goal.";
}

export function AdvancedOptions(props: AdvancedOptionsProps) {
  const { draft, update, invalidFields, noProviderReady } = props;

  return (
    <>
      <div className="field-label">
        <label htmlFor="quickLaunchMode">Run mode</label>
      </div>
      <select id="quickLaunchMode" value={draft.mode} onChange={(event) => update({ mode: event.target.value as LaunchMode })}>
        {Object.entries(LAUNCH_MODE_LABELS).map(([mode, label]) => (
          <option key={mode} value={mode}>
            {label}
          </option>
        ))}
      </select>
      {draft.mode === "explorer" && <ExplorerFields draft={draft} update={update} invalidFields={invalidFields} />}
      <div className="quick-launch__drawer" hidden={draft.mode === "explorer"}>
        {draft.mode !== "smoke" && (
          <GoalField
            mode={draft.mode}
            value={draft.goal}
            onChange={(goal) => update({ goal })}
            isInvalid={invalidFields.has("goal")}
            ignoredReason={describeIgnoredGoal(draft, noProviderReady)}
          />
        )}
        <TargetProfilePicker value={draft.profileId} onChange={(profileId) => update({ profileId })} />
        <RoutingSelect id="quickLaunchRouting" value={draft.routing} onChange={(routing) => update({ routing })} showReadinessNotes={false} />
        <label className="checkbox-field" htmlFor="quickLaunchRecordVideo">
          <input
            id="quickLaunchRecordVideo"
            type="checkbox"
            checked={resolveRecordVideo(draft)}
            onChange={(event) => update({ recordVideo: event.target.checked })}
          />
          Record a video of the run
        </label>
      </div>
      <CycleSelect id="quickLaunchCycle" label="Cycle" value={draft.cycleId} onChange={(cycleId) => update({ cycleId })} />
    </>
  );
}
