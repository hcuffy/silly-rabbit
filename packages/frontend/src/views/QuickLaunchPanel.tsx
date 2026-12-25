import { useState, type FormEvent } from "react";
import { flushSync } from "react-dom";
import { CaptureNewLogin } from "../components/CaptureNewLogin.js";
import { FieldHint } from "../components/FieldHint.js";
import { PillarToggles } from "../components/PillarToggles.js";
import { ProviderReadinessCard } from "../components/ProviderReadinessCard.js";
import { SavedLoginSelect } from "../components/SavedLoginSelect.js";
import { describeAdvancedOverrides } from "../lib/advancedOverrides.js";
import { useCyclesList } from "../lib/cycleQueries.js";
import { getLastUsedCycleId, setLastUsedCycleId } from "../lib/lastUsedCycle.js";
import { useLoginState } from "../lib/loginStateQueries.js";
import { createLaunchDraft, type LaunchDraft } from "../lib/launchDraft.js";
import { buildExplorerRequest, buildRunRequest, LAUNCH_FIELD_IDS, listRequiredFields, type LaunchFieldKey } from "../lib/launchRequest.js";
import { describeLaunchSummary } from "../lib/launchSummary.js";
import { useProvidersStatus } from "../lib/providerQueries.js";
import { useCreateExplorerRun, useCreateRun, useTargetProfilesList } from "../lib/queries.js";
import { findEmptyRequiredFields, focusFirstInvalidField } from "../lib/requiredFieldValidation.js";
import { AdvancedOptions } from "./AdvancedOptions.js";

const FEATURES_NEEDS_PROVIDER_REASON = "Needs Claude login or an API key";
const ADVANCED_PANEL_ID = "quickLaunchAdvanced";

function clearStaleInvalidFields(invalidFields: ReadonlySet<LaunchFieldKey>, patch: Partial<LaunchDraft>): ReadonlySet<LaunchFieldKey> {
  if (patch.mode !== undefined) {
    return new Set();
  }
  return new Set([...invalidFields].filter((key) => !(key in patch) && !(key === "targetUrl" && patch.profileId)));
}

export function QuickLaunchPanel({ onCreated }: { onCreated: (runId: string) => void }) {
  const [storedDraft, setStoredDraft] = useState(() => createLaunchDraft(getLastUsedCycleId() ?? ""));
  const [isAdvancedOpen, setIsAdvancedOpen] = useState(false);
  const [invalidFields, setInvalidFields] = useState<ReadonlySet<LaunchFieldKey>>(new Set());
  const [validationError, setValidationError] = useState<string | undefined>(undefined);
  const providerStatus = useProvidersStatus().data;
  const cycles = useCyclesList("active").data;
  const profiles = useTargetProfilesList().data;
  const profileLoginState = useLoginState(storedDraft.profileId || undefined).data;
  const runMutation = useCreateRun();
  const explorerMutation = useCreateExplorerRun();

  const noProviderReady = providerStatus !== undefined && providerStatus.configuredProviderIds.length === 0;
  const cycle = cycles?.find((candidate) => candidate.id === storedDraft.cycleId);
  const draft: LaunchDraft = {
    ...storedDraft,
    pillars: noProviderReady ? storedDraft.pillars.filter((pillar) => pillar !== "features") : storedDraft.pillars,
    cycleId: cycles === undefined || cycle ? storedDraft.cycleId : "",
  };
  const isExplorer = draft.mode === "explorer";
  const isUrlRequired = isExplorer || !draft.profileId;
  const activeMutation = isExplorer ? explorerMutation : runMutation;
  const isStarting = runMutation.isPending || explorerMutation.isPending;
  const profileName = profiles?.find((profile) => profile.id === draft.profileId)?.name;
  const overrides = describeAdvancedOverrides(draft, { profileName, cycleName: cycle?.name });
  const summary = describeLaunchSummary({ ...draft, cheapestModel: providerStatus?.recommendedDefault?.model });

  function update(patch: Partial<LaunchDraft>): void {
    setStoredDraft((current) => ({ ...current, ...patch }));
    setInvalidFields((current) => clearStaleInvalidFields(current, patch));
    if (patch.mode !== undefined) {
      setValidationError(undefined);
    }
  }

  function hasEmptyRequiredFields(): boolean {
    const requiredFields = listRequiredFields(draft);
    const emptyFields = findEmptyRequiredFields(requiredFields) as Set<LaunchFieldKey>;
    flushSync(() => {
      setInvalidFields(emptyFields);
      if ([...emptyFields].some((key) => key !== "targetUrl")) {
        setIsAdvancedOpen(true);
      }
    });
    focusFirstInvalidField(requiredFields, emptyFields);
    return emptyFields.size > 0;
  }

  function rememberCycle(): void {
    const holdsInactiveCycle = draft.cycleId !== storedDraft.cycleId;
    if (!holdsInactiveCycle) {
      setLastUsedCycleId(draft.cycleId);
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    setValidationError(undefined);
    if (hasEmptyRequiredFields()) {
      return;
    }
    const onSuccess = (response: { runId: string }): void => onCreated(response.runId);
    if (isExplorer) {
      const built = buildExplorerRequest(draft);
      if ("error" in built) {
        setValidationError(built.error);
        return;
      }
      rememberCycle();
      explorerMutation.mutate(built.input, { onSuccess });
      return;
    }
    const built = buildRunRequest(draft);
    if ("error" in built) {
      setValidationError(built.error);
      return;
    }
    rememberCycle();
    runMutation.mutate(built.input, { onSuccess });
  }

  return (
    <form className="new-run-form quick-launch" onSubmit={handleSubmit} noValidate aria-label="Quick launch">
      <h2 className="quick-launch__title">Audit any URL</h2>
      <p className="quick-launch__lede">Paste a page, pick what to test, and watch the live replay while findings come in.</p>
      <div className="quick-launch__row">
        <div className="quick-launch__url">
          <div className="field-label">
            <label htmlFor={LAUNCH_FIELD_IDS.targetUrl}>Target URL</label>
            {isUrlRequired && (
              <span className="field-required" aria-hidden="true">
                *
              </span>
            )}
            <FieldHint text="Any http:// or https:// page. The host must be on the server's allowed-domains list." />
          </div>
          <input
            id={LAUNCH_FIELD_IDS.targetUrl}
            type="text"
            inputMode="url"
            value={draft.targetUrl}
            onChange={(event) => update({ targetUrl: event.target.value })}
            placeholder={isUrlRequired ? "https://app.example.com" : "Defaults to the selected profile's base URL"}
            required={isUrlRequired}
            autoFocus
            aria-invalid={invalidFields.has("targetUrl")}
          />
        </div>
        <button type="submit" className="button button--primary quick-launch__submit" disabled={isStarting}>
          {isStarting ? "Starting…" : "Start audit"}
        </button>
      </div>
      {invalidFields.has("targetUrl") && (
        <p className="form-error" role="alert">
          Target URL is required.
        </p>
      )}
      {validationError && (
        <p className="form-error" role="alert">
          {validationError}
        </p>
      )}
      {activeMutation.isError && (
        <p className="form-error" role="alert">
          {activeMutation.error.message}
        </p>
      )}
      <p className="quick-launch__summary" aria-live="polite">
        {summary}
      </p>
      <ProviderReadinessCard />
      <div className="quick-launch__options" hidden={isExplorer}>
        <PillarToggles
          value={draft.pillars}
          onChange={(pillars) => update({ pillars })}
          disabledReasons={noProviderReady ? { features: FEATURES_NEEDS_PROVIDER_REASON } : {}}
        />
        <div>
          <SavedLoginSelect id="quickLaunchAuthProfile" value={draft.authProfile} onChange={(authProfile) => update({ authProfile })} />
          <CaptureNewLogin targetUrl={draft.targetUrl} onCaptured={(authProfile) => update({ authProfile })} />
          {draft.authProfile && profileLoginState?.configured && (
            <p className="field-note">The saved login is used instead of the target profile&apos;s captured login.</p>
          )}
        </div>
      </div>
      <div className="quick-launch__advanced">
        <button
          type="button"
          className="quick-launch__toggle"
          aria-expanded={isAdvancedOpen}
          aria-controls={ADVANCED_PANEL_ID}
          onClick={() => setIsAdvancedOpen((open) => !open)}>
          Advanced options
        </button>
        {!isAdvancedOpen && overrides.length > 0 && (
          <ul className="quick-launch__overrides" aria-label="Active advanced options">
            {overrides.map((override) => (
              <li key={override} className="status-badge status-badge--neutral">
                {override}
              </li>
            ))}
          </ul>
        )}
        <div id={ADVANCED_PANEL_ID} className="quick-launch__drawer" hidden={!isAdvancedOpen}>
          <AdvancedOptions draft={draft} update={update} invalidFields={invalidFields} noProviderReady={noProviderReady} />
        </div>
      </div>
    </form>
  );
}
