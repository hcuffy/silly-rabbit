import { LAUNCH_FIELD_IDS } from "../lib/launchRequest.js";
import type { LaunchMode } from "../lib/launchDraft.js";
import { ExampleSelect } from "./ExampleSelect.js";
import { FieldHint } from "./FieldHint.js";

const EXAMPLE_CHARTERS: readonly string[] = [
  "test the locations flow",
  "Log in, open account settings, change the display name, and confirm it saved.",
  "Add a new item to the cart, proceed to checkout, and confirm the order summary shows the correct total.",
  "Search for a customer by name, open their profile, and verify the contact details are displayed correctly.",
];

interface GoalFieldProps {
  mode: LaunchMode;
  value: string;
  onChange: (goal: string) => void;
  isInvalid: boolean;
  ignoredReason: string | undefined;
}

export function GoalField(props: GoalFieldProps) {
  const { mode, value, onChange, isInvalid, ignoredReason } = props;
  const isRequired = mode === "charter" || mode === "agent";

  return (
    <>
      <div className="field-label">
        <label htmlFor={LAUNCH_FIELD_IDS.goal}>{isRequired ? "Charter" : "Test goal (optional)"}</label>
        {isRequired && (
          <span className="field-required" aria-hidden="true">
            *
          </span>
        )}
        <FieldHint
          text={
            "A plain-language instruction: what to do, step by step if needed. No test ids needed. " +
            'Example: "Log in, open account settings, change the display name, and confirm it saved."'
          }
        />
      </div>
      <textarea
        id={LAUNCH_FIELD_IDS.goal}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder="Add an item to the cart and check the total"
        rows={3}
        required={isRequired}
        disabled={ignoredReason !== undefined}
        aria-invalid={isInvalid}
      />
      {isInvalid && (
        <p className="form-error" role="alert">
          Charter is required.
        </p>
      )}
      {ignoredReason && <p className="field-note">{ignoredReason}</p>}
      {ignoredReason === undefined && (
        <ExampleSelect label="Insert an example charter" placeholder="— insert an example charter —" examples={EXAMPLE_CHARTERS} onPick={onChange} />
      )}
    </>
  );
}
