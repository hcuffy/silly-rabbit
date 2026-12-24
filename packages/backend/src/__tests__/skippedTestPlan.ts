const SKIPPED_CHECK = { description: "noop", action: "click", expectedOutcome: "noop", inputValues: { "no-such-field": "x" } };

export const SKIPPED_TEST_PLAN = {
  hypotheses: [{ assumption: "the section accepts input", happyPathCheck: SKIPPED_CHECK, boundaryCheck: { ...SKIPPED_CHECK, category: "other" } }],
};
