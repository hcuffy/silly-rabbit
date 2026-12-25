import { LAUNCH_FIELD_IDS, type LaunchFieldKey } from "../lib/launchRequest.js";
import type { LaunchDraft } from "../lib/launchDraft.js";
import { ExampleSelect } from "./ExampleSelect.js";
import { FieldHint } from "./FieldHint.js";

const EXAMPLE_SECTION_DESCRIPTIONS: readonly string[] = [
  "the locations list and detail view",
  "billing and invoices",
  "user account settings",
  "the checkout and payment page",
];

interface ExplorerFieldsProps {
  draft: LaunchDraft;
  update: (patch: Partial<LaunchDraft>) => void;
  invalidFields: ReadonlySet<LaunchFieldKey>;
}

export function ExplorerFields({ draft, update, invalidFields }: ExplorerFieldsProps) {
  return (
    <>
      <p className="field-note">
        Explorer runs use the server&apos;s active target profile and its sign-in. Pillars, saved login, the target profile picker, AI provider and
        video do not apply here.
      </p>
      <div className="field-label">
        <label htmlFor={LAUNCH_FIELD_IDS.featureId}>Feature name</label>
        <span className="field-required" aria-hidden="true">
          *
        </span>
        <FieldHint text='A short name/slug for this feature, not a sentence. Example: "billing-invoices"' />
      </div>
      <input
        id={LAUNCH_FIELD_IDS.featureId}
        type="text"
        value={draft.featureId}
        onChange={(event) => update({ featureId: event.target.value })}
        placeholder="locations"
        required
        aria-invalid={invalidFields.has("featureId")}
      />
      {invalidFields.has("featureId") && (
        <p className="form-error" role="alert">
          Feature name is required.
        </p>
      )}
      <div className="field-label">
        <label htmlFor={LAUNCH_FIELD_IDS.sectionDescription}>Section description</label>
        <span className="field-required" aria-hidden="true">
          *
        </span>
        <FieldHint
          text={
            "A SHORT description matching how this section appears in navigation " +
            '(e.g. "the billing and invoices page") — NOT a multi-step instruction. ' +
            "The explorer finds the section by this description, then decides itself what to test. " +
            'A full instruction here causes "section not found in navigation" errors.'
          }
        />
      </div>
      <textarea
        id={LAUNCH_FIELD_IDS.sectionDescription}
        value={draft.sectionDescription}
        onChange={(event) => update({ sectionDescription: event.target.value })}
        placeholder="the locations list and detail view"
        rows={3}
        required
        aria-invalid={invalidFields.has("sectionDescription")}
      />
      {invalidFields.has("sectionDescription") && (
        <p className="form-error" role="alert">
          Section description is required.
        </p>
      )}
      <ExampleSelect
        label="Insert an example section description"
        placeholder="— insert an example description —"
        examples={EXAMPLE_SECTION_DESCRIPTIONS}
        onPick={(sectionDescription) => update({ sectionDescription })}
      />
    </>
  );
}
