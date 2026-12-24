import type { BrowserContext } from "playwright";

export const FIXTURE_BASE_URL = "http://fixture.test";

const SIGN_IN_PAGE = `<!doctype html><html><head><title>Sign in</title></head><body>
<h1>Sign in</h1>
<form action="/dashboard" method="get">
  <label for="email">Email</label>
  <input id="email" name="email" type="email" placeholder="you@example.com">
  <label for="password">Password</label>
  <input id="password" name="password" type="password" placeholder="Your password">
  <button type="submit">Sign in</button>
</form>
<a href="/list">Open the list</a>
</body></html>`;

const DASHBOARD_PAGE = `<!doctype html><html><head><title>Dashboard</title></head><body>
<h1>Welcome back</h1>
<label for="plan">Plan</label>
<select id="plan"><option>Free</option><option>Pro</option></select>
<button type="button" onclick="fetch('/api/fail')">Load data</button>
<button type="button" onclick="console.error('widget exploded')">Run widget</button>
<button type="button" onclick="document.body.setAttribute('data-deleted','yes')">Delete account</button>
</body></html>`;

const LIST_PAGE = `<!doctype html><html><head><title>List</title></head><body>
<h1>Items</h1>
<ul><li>Alpha <button type="button">Open</button></li><li>Beta <button type="button">Open</button></li></ul>
</body></html>`;

const CANVAS_PAGE = `<!doctype html><html><head><title>Canvas</title></head><body><canvas width="200" height="100"></canvas></body></html>`;

const PAGES: Record<string, string> = {
  "/": SIGN_IN_PAGE,
  "/dashboard": DASHBOARD_PAGE,
  "/list": LIST_PAGE,
  "/canvas": CANVAS_PAGE,
};

export const FIXTURE_HTML = Object.values(PAGES).join("\n");

export async function installAgentFixture(context: BrowserContext): Promise<void> {
  await context.route(`${FIXTURE_BASE_URL}/**`, async (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/api/fail") {
      await route.fulfill({ status: 500, contentType: "application/json", body: "{}" });
      return;
    }
    const body = PAGES[pathname];
    if (!body) {
      await route.fulfill({ status: 404, contentType: "text/plain", body: "not found" });
      return;
    }
    await route.fulfill({ status: 200, contentType: "text/html", body });
  });
}
