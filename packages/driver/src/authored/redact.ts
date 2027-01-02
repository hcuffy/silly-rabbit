import { describeStepFailure } from "./stepFailure.js";
import type { ExecutedTest, ExecutedTestStep } from "./types.js";

const MINIMUM_REDACTED_LENGTH = 3;

type TextRedactor = (text: string) => string;

function encodedForms(secret: string): string[] {
  const jsonEscaped = JSON.stringify(secret).slice(1, -1);
  const url = new URL("http://redaction.invalid/");
  url.search = secret;
  url.hash = secret;
  return [
    secret,
    encodeURIComponent(secret),
    encodeURI(secret),
    new URLSearchParams({ value: secret }).toString().slice("value=".length),
    url.search.slice(1),
    url.hash.slice(1),
    jsonEscaped,
    jsonEscaped.replaceAll(String.raw`\"`, '"').replaceAll("'", String.raw`\'`),
  ];
}

function createTextRedactor(secrets: ReadonlyMap<string, string>): TextRedactor {
  const replacements = [...secrets]
    .filter(([, secret]) => secret.length >= MINIMUM_REDACTED_LENGTH)
    .flatMap(([name, secret]) => [...new Set(encodedForms(secret))].map((needle) => ({ needle, name })))
    .sort((left, right) => right.needle.length - left.needle.length);
  return (text) => replacements.reduce((redacted, { needle, name }) => redacted.replaceAll(needle, `{{ env.${name} }}`), text);
}

function redactValues(value: unknown, redact: TextRedactor): unknown {
  if (Array.isArray(value)) {
    return value.map((entry) => redactValues(entry, redact));
  }
  if (typeof value === "string") {
    return redact(value);
  }
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, redactValues(entry, redact)]));
  }
  return value;
}

function redactStep(step: ExecutedTestStep, redact: TextRedactor): ExecutedTestStep {
  const { action, locator, url, error } = step;
  const redactedAction = redactValues(action, redact) as ExecutedTestStep["action"];
  const redactedError = error === undefined ? undefined : redact(error);
  return {
    ...step,
    action: redactedAction,
    locator: locator && (redactValues(locator, redact) as ExecutedTestStep["locator"]),
    failure: redactedError === undefined ? undefined : describeStepFailure(redactedAction, redactedError),
    url: url === undefined ? undefined : redact(url),
    error: redactedError,
  };
}

export function createResultRedactor(secrets: ReadonlyMap<string, string>): (result: ExecutedTest) => ExecutedTest {
  const redact = createTextRedactor(secrets);
  return (result) => ({
    ...result,
    name: redact(result.name),
    startUrl: redact(result.startUrl),
    baseUrl: result.baseUrl === undefined ? undefined : redact(result.baseUrl),
    error: result.error === undefined ? undefined : redact(result.error),
    failedAttempts: result.failedAttempts?.map((entry) => ({ ...entry, error: redact(entry.error) })),
    steps: result.steps.map((step) => redactStep(step, redact)),
  });
}
