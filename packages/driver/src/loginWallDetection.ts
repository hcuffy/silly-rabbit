import type { Page } from "playwright";

const LOGIN_PATH_PATTERN = /(?:^|\/)(?:log-?in|sign-?in|sign_in|sso|saml2?|oauth2?|authorize)(?:\/|$)/i;
const UNAUTHORIZED_STATUS = 401;

export interface LoginWallDetectionOptions {
  requestedUrl: string;
  loginUrl?: string;
  responseStatus?: number;
}

export interface LoginWallDetection {
  detected: boolean;
  reason?: string;
}

function samePage(first: URL, second: URL): boolean {
  return first.origin === second.origin && first.pathname === second.pathname;
}

function parseUrl(value: string): URL | undefined {
  try {
    return new URL(value);
  } catch {
    return undefined;
  }
}

function detectFromNavigation(currentUrl: URL, options: LoginWallDetectionOptions): string | undefined {
  const requestedUrl = parseUrl(options.requestedUrl);
  const loginUrl = options.loginUrl ? parseUrl(options.loginUrl) : undefined;

  if (options.responseStatus === UNAUTHORIZED_STATUS) {
    return `target answered HTTP ${UNAUTHORIZED_STATUS}`;
  }
  if (requestedUrl && samePage(currentUrl, requestedUrl)) {
    return undefined;
  }
  if (loginUrl && samePage(currentUrl, loginUrl)) {
    return `redirected to the login page ${currentUrl.pathname}`;
  }
  if (requestedUrl && currentUrl.origin !== requestedUrl.origin) {
    return `redirected to a different origin ${currentUrl.origin}`;
  }
  if (LOGIN_PATH_PATTERN.test(currentUrl.pathname)) {
    return `redirected to a login-like path ${currentUrl.pathname}`;
  }
  return undefined;
}

async function hasLoginForm(page: Page): Promise<boolean> {
  return (await page.locator('input[type="password"]:visible').count()) === 1;
}

export async function detectLoginWall(page: Page, options: LoginWallDetectionOptions): Promise<LoginWallDetection> {
  const navigationReason = detectFromNavigation(new URL(page.url()), options);
  if (navigationReason) {
    return { detected: true, reason: navigationReason };
  }
  if (await hasLoginForm(page)) {
    return { detected: true, reason: "page shows a login form (a single visible password field)" };
  }
  return { detected: false };
}
