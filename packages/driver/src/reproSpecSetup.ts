import type { SessionRecordingStep } from "@silly-rabbit/shared";
import type { LoginCreds } from "./login.js";
import { environmentValue, helperBlocks, literal } from "./playwrightExport/code.js";
import { sessionBody } from "./playwrightExport/sessionSpec.js";

export type ReproLogin = Pick<LoginCreds, "loginUrl" | "emailSelector" | "passwordSelector" | "submitSelector" | "nextSelector">;

export interface ReproSetup {
  baseUrl: string;
  login?: ReproLogin;
  usesStoredLogin?: boolean;
  steps?: SessionRecordingStep[];
}

export interface ReproPreamble {
  declarations: string[];
  fixtures: string[];
  loginLines: string[];
  visitLines: string[];
}

function loginLines(login: ReproLogin): string[] {
  const { loginUrl, emailSelector, passwordSelector, submitSelector, nextSelector } = login;
  return [
    `await page.goto(${literal(loginUrl)});`,
    `await page.locator(${literal(emailSelector)}).fill(${environmentValue("TEST_LOGIN_EMAIL")});`,
    ...(nextSelector ? [`await page.locator(${literal(nextSelector)}).click();`] : []),
    `await page.locator(${literal(passwordSelector)}).fill(${environmentValue("TEST_PASSWORD")});`,
    `await Promise.all([page.waitForURL((url) => url.href !== ${literal(loginUrl)}), page.locator(${literal(submitSelector)}).click()]);`,
  ];
}

export function reproPreamble(url: string, setup: ReproSetup | undefined): ReproPreamble {
  const login = setup?.login ? loginLines(setup.login) : [];
  const storedLogin = setup?.usesStoredLogin ? ["test.use({ storageState: process.env.TEST_STORAGE_STATE });"] : [];
  const replay = setup?.steps?.length ? sessionBody({ targetBaseUrl: setup.baseUrl, steps: setup.steps }, { assertOutcomes: false }) : undefined;
  const visitLines = replay?.body ?? [`await page.goto(${JSON.stringify(url)});`];
  return {
    declarations: [...helperBlocks([...login, ...visitLines], replay?.baseOrigin ?? new URL(url).origin), ...storedLogin],
    fixtures: replay?.fixtures ?? ["page"],
    loginLines: login,
    visitLines,
  };
}
