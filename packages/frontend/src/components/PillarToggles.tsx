import { TEST_PILLAR_LABELS, TEST_PILLARS, type TestPillar } from "@silly-rabbit/shared";

const PILLAR_DESCRIPTIONS: Record<TestPillar, string> = {
  uiux: "Visual and layout checks; records a video for the judge",
  security: "Passive header, cookie and information-leak checks",
  features: "An AI agent works toward your goal (needs a provider)",
  performance: "TTFB, FCP, LCP, CLS, slow requests and heavy assets",
};

interface PillarTogglesProps {
  value: readonly TestPillar[];
  onChange: (pillars: TestPillar[]) => void;
}

export function PillarToggles({ value, onChange }: PillarTogglesProps) {
  function toggle(pillar: TestPillar, checked: boolean): void {
    onChange(TEST_PILLARS.filter((candidate) => (candidate === pillar ? checked : value.includes(candidate))));
  }

  return (
    <fieldset className="pillar-toggles">
      <legend>What to test</legend>
      {TEST_PILLARS.map((pillar) => (
        <label key={pillar} className="checkbox-field" title={PILLAR_DESCRIPTIONS[pillar]}>
          <input type="checkbox" checked={value.includes(pillar)} onChange={(event) => toggle(pillar, event.target.checked)} />
          {TEST_PILLAR_LABELS[pillar]}
        </label>
      ))}
    </fieldset>
  );
}
