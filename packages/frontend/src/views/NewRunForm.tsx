import {
  isScriptedCharterSupported,
  RUN_MODES,
  UNSUPPORTED_SCRIPTED_CHARTER_MESSAGE,
  type RoutingPreference,
  type RunMode,
} from "@silly-rabbit/shared";
import { useState, type FormEvent } from "react";
import { CreateRunInputSchema } from "../lib/apiClient.js";
import { CycleSelect } from "../components/CycleSelect.js";
import { FieldHint } from "../components/FieldHint.js";
import { RoutingSelect } from "../components/RoutingSelect.js";
import { TargetProfilePicker } from "../components/TargetProfilePicker.js";
import { getLastUsedCycleId, setLastUsedCycleId } from "../lib/lastUsedCycle.js";
import { useCreateRun } from "../lib/queries.js";
import { findEmptyRequiredFields, focusFirstInvalidField } from "../lib/requiredFieldValidation.js";

const CHARTER_REQUIRED_MESSAGE = "Charter is required.";
const TARGET_BASE_URL_REQUIRED_MESSAGE = "Target base URL is required.";

const EXAMPLE_CHARTERS: readonly string[] = [
  "test the locations flow",
  "Log in, open account settings, change the display name, and confirm it saved.",
  "Add a new item to the cart, proceed to checkout, and confirm the order summary shows the correct total.",
  "Search for a customer by name, open their profile, and verify the contact details are displayed correctly.",
];

const MODE_LABELS: Record<RunMode, string> = {
  charter: "Charter — follow a plain-language instruction",
  smoke: "Smoke — visit the target and any listed routes, no charter needed",
  agent: "Agent — an AI navigates by accessibility snapshot, then a script verifies the end state",
};

export function NewRunForm({ onCreated }: { onCreated: (runId: string) => void }) {
  const [profileId, setProfileId] = useState("");
  const [mode, setMode] = useState<RunMode>("agent");
  const [recordVideo, setRecordVideo] = useState(true);
  const [routing, setRouting] = useState<RoutingPreference>("auto");
  const [charter, setCharter] = useState("");
  const [targetBaseUrl, setTargetBaseUrl] = useState("");
  const [cycleId, setCycleId] = useState(() => getLastUsedCycleId() ?? "");
  const [validationError, setValidationError] = useState<string | undefined>(undefined);
  const [invalidFields, setInvalidFields] = useState<Set<string>>(new Set());
  const mutation = useCreateRun();

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const requiredFields = [
      ...(mode !== "smoke" ? [{ key: "charter", id: "charter", value: charter }] : []),
      ...(profileId ? [] : [{ key: "targetBaseUrl", id: "targetBaseUrl", value: targetBaseUrl }]),
    ];
    const emptyFields = findEmptyRequiredFields(requiredFields);
    if (emptyFields.size > 0) {
      setInvalidFields(emptyFields);
      focusFirstInvalidField(requiredFields, emptyFields);
      return;
    }
    setInvalidFields(new Set());
    if (mode === "charter" && !isScriptedCharterSupported(charter)) {
      setValidationError(UNSUPPORTED_SCRIPTED_CHARTER_MESSAGE);
      return;
    }

    const parsed = CreateRunInputSchema.safeParse({
      mode,
      charter: mode === "smoke" ? undefined : charter,
      targetBaseUrl: targetBaseUrl || undefined,
      profileId: profileId || undefined,
      recordVideo,
      cycleId: cycleId || undefined,
      routing: routing === "auto" ? undefined : routing,
    });
    if (!parsed.success) {
      setValidationError(parsed.error.issues[0]?.message ?? "Invalid input.");
      return;
    }
    setValidationError(undefined);
    if (cycleId) {
      setLastUsedCycleId(cycleId);
    }
    mutation.mutate(parsed.data, {
      onSuccess: (response) => onCreated(response.runId),
    });
  }

  return (
    <form className="new-run-form" onSubmit={handleSubmit} noValidate>
      <h2>New run</h2>
      <TargetProfilePicker value={profileId} onChange={setProfileId} />
      <div className="field-label">
        <label htmlFor="mode">Mode</label>
      </div>
      <select id="mode" value={mode} onChange={(event) => setMode(event.target.value as RunMode)}>
        {RUN_MODES.map((runMode) => (
          <option key={runMode} value={runMode}>
            {MODE_LABELS[runMode]}
          </option>
        ))}
      </select>
      {mode !== "smoke" && (
        <>
          <div className="field-label">
            <label htmlFor="charter">Charter</label>
            <span className="field-required" aria-hidden="true">
              *
            </span>
            <FieldHint
              text={
                "A full plain-language instruction: what to do, step by step if needed. " +
                'Example: "Log in, open account settings, change the display name, and confirm it saved."'
              }
            />
          </div>
          <textarea
            id="charter"
            value={charter}
            onChange={(event) => setCharter(event.target.value)}
            placeholder="test the locations flow"
            rows={3}
            required
            aria-invalid={invalidFields.has("charter")}
          />
          {invalidFields.has("charter") && (
            <p className="form-error" role="alert">
              {CHARTER_REQUIRED_MESSAGE}
            </p>
          )}
          <select
            aria-label="Insert an example charter"
            value=""
            onChange={(event) => {
              if (event.target.value) {
                setCharter(event.target.value);
              }
            }}>
            <option value="">— insert an example charter —</option>
            {EXAMPLE_CHARTERS.map((example) => (
              <option key={example} value={example}>
                {example}
              </option>
            ))}
          </select>
        </>
      )}
      <div className="field-label">
        <label htmlFor="targetBaseUrl">Target base URL</label>
        {!profileId && (
          <span className="field-required" aria-hidden="true">
            *
          </span>
        )}
        <FieldHint text="The base URL of the target app to run this charter against (scheme + host, no path)." />
      </div>
      <input
        id="targetBaseUrl"
        type="text"
        value={targetBaseUrl}
        onChange={(event) => setTargetBaseUrl(event.target.value)}
        placeholder={profileId ? "Defaults to the selected profile's base URL" : "https://dev.rabbit.example"}
        required={!profileId}
        aria-invalid={invalidFields.has("targetBaseUrl")}
      />
      {invalidFields.has("targetBaseUrl") && (
        <p className="form-error" role="alert">
          {TARGET_BASE_URL_REQUIRED_MESSAGE}
        </p>
      )}
      <RoutingSelect value={routing} onChange={setRouting} />
      <label className="checkbox-field" htmlFor="recordVideo">
        <input id="recordVideo" type="checkbox" checked={recordVideo} onChange={(event) => setRecordVideo(event.target.checked)} />
        Record a video of the run
      </label>
      <CycleSelect id="cycleId" label="Cycle" value={cycleId} onChange={setCycleId} />
      <button type="submit" className="button button--primary" disabled={mutation.isPending}>
        {mutation.isPending ? "Starting…" : "Run"}
      </button>
      {validationError && (
        <p className="form-error" role="alert">
          {validationError}
        </p>
      )}
      {mutation.isError && (
        <p className="form-error" role="alert">
          {mutation.error.message}
        </p>
      )}
    </form>
  );
}
