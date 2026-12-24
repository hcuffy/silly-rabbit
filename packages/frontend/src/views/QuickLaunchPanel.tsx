import {
  buildQuickLaunchRunRequest,
  DEFAULT_TEST_PILLARS,
  QuickLaunchInputSchema,
  type RoutingPreference,
  type TestPillar,
} from "@silly-rabbit/shared";
import { useState, type FormEvent } from "react";
import { FieldHint } from "../components/FieldHint.js";
import { PillarToggles } from "../components/PillarToggles.js";
import { ProviderStatusPills } from "../components/ProviderStatusPills.js";
import { RoutingSelect } from "../components/RoutingSelect.js";
import { useAuthProfiles } from "../lib/authProfileQueries.js";
import { useCreateRun } from "../lib/queries.js";
import { findEmptyRequiredFields, focusFirstInvalidField } from "../lib/requiredFieldValidation.js";

const URL_REQUIRED_MESSAGE = "Target URL is required.";
const NO_AUTH_PROFILE = "";

export function QuickLaunchPanel({ onCreated }: { onCreated: (runId: string) => void }) {
  const [targetUrl, setTargetUrl] = useState("");
  const [goal, setGoal] = useState("");
  const [pillars, setPillars] = useState<TestPillar[]>([...DEFAULT_TEST_PILLARS]);
  const [routing, setRouting] = useState<RoutingPreference>("auto");
  const [authProfile, setAuthProfile] = useState(NO_AUTH_PROFILE);
  const [urlMissing, setUrlMissing] = useState(false);
  const [validationError, setValidationError] = useState<string | undefined>(undefined);
  const authProfiles = useAuthProfiles().data?.names ?? [];
  const mutation = useCreateRun();

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const requiredFields = [{ key: "targetUrl", id: "quickLaunchUrl", value: targetUrl }];
    const emptyFields = findEmptyRequiredFields(requiredFields);
    setUrlMissing(emptyFields.size > 0);
    if (emptyFields.size > 0) {
      focusFirstInvalidField(requiredFields, emptyFields);
      return;
    }

    const parsed = QuickLaunchInputSchema.safeParse({
      targetUrl,
      goal: goal || undefined,
      pillars,
      routing,
      authProfile: authProfile || undefined,
    });
    if (!parsed.success) {
      setValidationError(parsed.error.issues[0]?.message ?? "Invalid input.");
      return;
    }
    setValidationError(undefined);
    mutation.mutate(buildQuickLaunchRunRequest(parsed.data), { onSuccess: (response) => onCreated(response.runId) });
  }

  const goalIgnored = !pillars.includes("features");

  return (
    <form className="new-run-form quick-launch" onSubmit={handleSubmit} noValidate aria-label="Quick launch">
      <h2>Test any URL</h2>
      <ProviderStatusPills />
      <div className="field-label">
        <label htmlFor="quickLaunchUrl">Target URL</label>
        <span className="field-required" aria-hidden="true">
          *
        </span>
        <FieldHint text="Any http:// or https:// page. The host must be on the server's allowed-domains list." />
      </div>
      <input
        id="quickLaunchUrl"
        type="text"
        inputMode="url"
        value={targetUrl}
        onChange={(event) => setTargetUrl(event.target.value)}
        placeholder="https://app.example.com"
        required
        aria-invalid={urlMissing}
      />
      {urlMissing && (
        <p className="form-error" role="alert">
          {URL_REQUIRED_MESSAGE}
        </p>
      )}
      <div className="field-label">
        <label htmlFor="quickLaunchGoal">Test goal (optional)</label>
        <FieldHint text="Plain English, no test ids needed. Used by the Features pillar, where an AI agent navigates for you." />
      </div>
      <textarea
        id="quickLaunchGoal"
        value={goal}
        onChange={(event) => setGoal(event.target.value)}
        placeholder="Add an item to the cart and check the total"
        rows={2}
        disabled={goalIgnored}
      />
      {goalIgnored && <p className="field-note">Turn on Features to let an AI agent work toward a goal.</p>}
      <PillarToggles value={pillars} onChange={setPillars} />
      <RoutingSelect id="quickLaunchRouting" value={routing} onChange={setRouting} />
      {authProfiles.length > 0 && (
        <>
          <div className="field-label">
            <label htmlFor="quickLaunchAuthProfile">Saved login</label>
            <FieldHint text="A browser login saved on this machine, for testing pages behind a sign-in. Only its name is shown." />
          </div>
          <select id="quickLaunchAuthProfile" value={authProfile} onChange={(event) => setAuthProfile(event.target.value)}>
            <option value={NO_AUTH_PROFILE}>— no saved login —</option>
            {authProfiles.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </>
      )}
      <button type="submit" className="button button--primary" disabled={mutation.isPending}>
        {mutation.isPending ? "Starting…" : "Run Audit"}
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
