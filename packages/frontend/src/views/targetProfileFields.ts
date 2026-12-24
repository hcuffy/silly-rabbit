type FieldState = readonly [string, (value: string) => void];

type OptionalFieldKey =
  "loginUrl" | "email" | "password" | "emailSelector" | "passwordSelector" | "submitSelector" | "nextSelector" | "timeoutMs" | "locationsPath";

interface OptionalField {
  id: string;
  label: string;
  hint: string;
  type?: "email" | "password" | "number";
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
}

export function buildOptionalFields(mode: "create" | "edit", fields: Record<OptionalFieldKey, FieldState>): OptionalField[] {
  return [
    {
      id: "tp-loginUrl",
      label: "Login URL",
      hint: "The login page URL for this target, if it requires auto-login. Leave blank to skip login entirely for runs using this profile.",
      value: fields.loginUrl[0],
      onChange: fields.loginUrl[1],
      placeholder: "https://release.rabbit.example/#/login",
    },
    {
      id: "tp-email",
      label: "Login email",
      hint: "The login email/username value for this target. Write-only — never shown again after saving, including in Edit mode.",
      type: "email" as const,
      value: fields.email[0],
      onChange: fields.email[1],
      placeholder: mode === "edit" ? "leave blank to keep current value" : "test@example.com",
    },
    {
      id: "tp-password",
      label: "Login password",
      hint:
        "The login password value for this target. Encrypted at rest, write-only — leave blank in " +
        "Edit mode to keep the current password unchanged.",
      type: "password" as const,
      value: fields.password[0],
      onChange: fields.password[1],
      placeholder: mode === "edit" ? "leave blank to keep current value" : "",
    },
    {
      id: "tp-emailSelector",
      label: "Email field selector",
      hint: 'CSS selector for the login email/username input on the login page, e.g. [data-cy-id="login.email"].',
      value: fields.emailSelector[0],
      onChange: fields.emailSelector[1],
      placeholder: '[data-cy-id="login.email"]',
    },
    {
      id: "tp-passwordSelector",
      label: "Password field selector",
      hint: "CSS selector for the login password input on the login page.",
      value: fields.passwordSelector[0],
      onChange: fields.passwordSelector[1],
      placeholder: '[data-cy-id="login.password"]',
    },
    {
      id: "tp-submitSelector",
      label: "Submit button selector",
      hint: "CSS selector for the login form's submit button.",
      value: fields.submitSelector[0],
      onChange: fields.submitSelector[1],
      placeholder: '[data-cy-id="login.button"]',
    },
    {
      id: "tp-nextSelector",
      label: '"Next" button selector (2-step login)',
      hint:
        'CSS selector for an intermediate "Next" button, only needed for 2-step logins where email and ' +
        "password are on separate screens. Leave blank for single-step logins.",
      value: fields.nextSelector[0],
      onChange: fields.nextSelector[1],
      placeholder: "optional",
    },
    {
      id: "tp-timeoutMs",
      label: "Login timeout (ms)",
      hint: "Milliseconds to wait for each login step before timing out. Leave blank for the default (10000ms).",
      type: "number" as const,
      value: fields.timeoutMs[0],
      onChange: fields.timeoutMs[1],
      placeholder: "10000",
    },
    {
      id: "tp-locationsPath",
      label: "Locations path override",
      hint:
        'Overrides the default route the explorer\'s built-in "go to locations" charter step navigates to. ' +
        "Leave blank unless this target's locations flow uses a non-default route.",
      value: fields.locationsPath[0],
      onChange: fields.locationsPath[1],
      placeholder: "optional",
    },
  ];
}
