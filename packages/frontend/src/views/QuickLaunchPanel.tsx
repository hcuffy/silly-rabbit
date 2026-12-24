import {
  buildQuickLaunchRunRequest,
  DEFAULT_TEST_PILLARS,
  QuickLaunchInputSchema,
  type RoutingPreference,
  type TestPillar,
} from "@silly-rabbit/shared";
import { useState, type FormEvent } from "react";
import { CaptureNewLogin } from "../components/CaptureNewLogin.js";
import { FieldHint } from "../components/FieldHint.js";
import { PillarToggles } from "../components/PillarToggles.js";
import { ProviderReadinessCard } from "../components/ProviderReadinessCard.js";
import { NO_SAVED_LOGIN, SavedLoginSelect } from "../components/SavedLoginSelect.js";
import { RoutingSelect } from "../components/RoutingSelect.js";
import { describeLaunchSummary } from "../lib/launchSummary.js";
import { useProvidersStatus } from "../lib/providerQueries.js";
import { useCreateRun } from "../lib/queries.js";
import { findEmptyRequiredFields, focusFirstInvalidField } from "../lib/requiredFieldValidation.js";

const URL_REQUIRED_MESSAGE = "Target URL is required.";
const FEATURES_NEEDS_PROVIDER_REASON = "Needs Claude login or an API key";

export function QuickLaunchPanel({ onCreated }: { onCreated: (runId: string) => void }) {
  const [targetUrl, setTargetUrl] = useState("");
  const [goal, setGoal] = useState("");
  const [selectedPillars, setSelectedPillars] = useState<TestPillar[]>([...DEFAULT_TEST_PILLARS]);
  const [routing, setRouting] = useState<RoutingPreference>("auto");
  const [authProfile, setAuthProfile] = useState(NO_SAVED_LOGIN);
  const [urlMissing, setUrlMissing] = useState(false);
  const [validationError, setValidationError] = useState<string | undefined>(undefined);
  const providerStatus = useProvidersStatus().data;
  const mutation = useCreateRun();

  const noProviderReady = providerStatus !== undefined && providerStatus.configuredProviderIds.length === 0;
  const pillars = noProviderReady ? selectedPillars.filter((pillar) => pillar !== "features") : selectedPillars;
  const goalIgnored = !pillars.includes("features");
  const summary = describeLaunchSummary({ pillars, goal, routing, cheapestModel: providerStatus?.recommendedDefault?.model });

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

  return (
    <form className="new-run-form quick-launch" onSubmit={handleSubmit} noValidate aria-label="Quick launch">
      <h2 className="quick-launch__title">Audit any URL</h2>
      <p className="quick-launch__lede">Paste a page, pick what to test, and watch the live replay while findings come in.</p>
      <div className="quick-launch__row">
        <div className="quick-launch__url">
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
            autoFocus
            aria-invalid={urlMissing}
          />
        </div>
        <button type="submit" className="button button--primary quick-launch__submit" disabled={mutation.isPending}>
          {mutation.isPending ? "Starting…" : "Start audit"}
        </button>
      </div>
      {urlMissing && (
        <p className="form-error" role="alert">
          {URL_REQUIRED_MESSAGE}
        </p>
      )}
      <p className="quick-launch__summary" aria-live="polite">
        {summary}
      </p>
      <ProviderReadinessCard />
      <PillarToggles
        value={pillars}
        onChange={setSelectedPillars}
        disabledReasons={noProviderReady ? { features: FEATURES_NEEDS_PROVIDER_REASON } : {}}
      />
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
      {goalIgnored && (
        <p className="field-note">{noProviderReady ? "A goal needs an AI provider." : "Turn on Features to let an AI agent work toward a goal."}</p>
      )}
      <div className="quick-launch__options">
        <div>
          <RoutingSelect id="quickLaunchRouting" value={routing} onChange={setRouting} showReadinessNotes={false} />
        </div>
        <div>
          <SavedLoginSelect id="quickLaunchAuthProfile" value={authProfile} onChange={setAuthProfile} />
          <CaptureNewLogin targetUrl={targetUrl} onCaptured={setAuthProfile} />
        </div>
      </div>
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
