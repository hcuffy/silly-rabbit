import { TEST_PILLAR_LABELS, TEST_PILLARS, type TestPillar } from "@silly-rabbit/shared";

export const PILLAR_DESCRIPTIONS: Record<TestPillar, string> = {
  uiux: "Visual and layout checks; records a video for the judge.",
  security: "Passive header, cookie and information-leak checks.",
  features: "An AI agent works toward your goal.",
  performance: "TTFB, FCP, LCP, CLS, slow requests and heavy assets.",
};

interface PillarTogglesProps {
  value: readonly TestPillar[];
  onChange: (pillars: TestPillar[]) => void;
  disabledReasons?: Partial<Record<TestPillar, string>>;
}

export function PillarToggles({ value, onChange, disabledReasons = {} }: PillarTogglesProps) {
  function toggle(pillar: TestPillar, checked: boolean): void {
    onChange(TEST_PILLARS.filter((candidate) => (candidate === pillar ? checked : value.includes(candidate))));
  }

  return (
    <fieldset className="pillar-toggles">
      <legend>What to test</legend>
      {TEST_PILLARS.map((pillar) => {
        const disabledReason = disabledReasons[pillar];
        const nameId = `pillar-${pillar}-name`;
        const descriptionId = `pillar-${pillar}-description`;
        return (
          <label key={pillar} className={`pillar-option${disabledReason ? " pillar-option--disabled" : ""}`}>
            <input
              type="checkbox"
              checked={value.includes(pillar) && disabledReason === undefined}
              disabled={disabledReason !== undefined}
              aria-labelledby={nameId}
              aria-describedby={descriptionId}
              onChange={(event) => toggle(pillar, event.target.checked)}
            />
            <span className="pillar-option__text">
              <span id={nameId} className="pillar-option__name">
                {TEST_PILLAR_LABELS[pillar]}
              </span>
              <span id={descriptionId} className="pillar-option__description">
                {PILLAR_DESCRIPTIONS[pillar]}
                {disabledReason && <strong className="pillar-option__reason"> {disabledReason}</strong>}
              </span>
            </span>
          </label>
        );
      })}
    </fieldset>
  );
}
