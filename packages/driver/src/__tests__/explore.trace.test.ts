import { execFile } from "node:child_process";
import { mkdtemp, readdir, stat } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { explore } from "../explore.js";
import { launchChromium } from "../launchChromium.js";
import { installMockTarget } from "../mock/routes.js";
import { MOCK_BASE_URL } from "../mock/constants.js";

describe("explore run trace", () => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await launchChromium();
  });

  afterAll(async () => {
    await browser.close();
  });

  it.each(["charter", "smoke"] as const)(
    "saves a Playwright trace beside the video in %s mode",
    async (mode) => {
      const directory = await mkdtemp(join(tmpdir(), "silly-rabbit-trace-"));

      await explore({
        charter: "test the locations flow",
        mode,
        baseUrl: MOCK_BASE_URL,
        browser,
        installRoutes: (context) => installMockTarget(context, "baseline", { recordId: "1", timestamp: "today", count: 1 }),
        recordVideo: { destinationPath: join(directory, "run.webm") },
      });

      expect((await stat(join(directory, "run.trace.zip"))).size).toBeGreaterThan(0);
    },
    60_000,
  );
});

const PASSWORD = "correct-horse-battery-staple";
const LOGIN_PAGE = `<!doctype html><html lang="en"><head><title>Login</title></head><body>
<form><input id="email"><input id="password" type="password"><input id="mirror" type="hidden">
<div id="host"></div><button id="submit" type="button">Sign in</button></form><main><h1>Signed in marker</h1></main>
<script>
const shadow = document.querySelector("#host").attachShadow({ mode: "open" });
shadow.innerHTML = '<input type="text">';
const field = document.querySelector("#password");
field.addEventListener("input", () => {
  field.setAttribute("value", field.value);
  document.querySelector("#mirror").value = field.value;
  shadow.querySelector("input").value = field.value;
});
document.querySelector("#submit").addEventListener("click", () => {
  document.querySelector("form").style.display = "none";
  history.pushState({}, "", "/home");
});
</script></body></html>`;

describe("explore run trace after a login", () => {
  let browser: Browser;
  let server: Server;
  let tracePath: string;

  beforeAll(async () => {
    browser = await launchChromium();
    server = createServer((_request, response) => response.writeHead(200, { "content-type": "text/html" }).end(LOGIN_PAGE));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const directory = join(await mkdtemp(join(tmpdir(), "silly-rabbit-trace-login-")), "videos");
    tracePath = join(directory, "run.trace.zip");
    await explore({
      charter: "signed in",
      mode: "smoke",
      baseUrl,
      browser,
      loginCreds: {
        loginUrl: `${baseUrl}/login`,
        email: "someone@app.test",
        password: PASSWORD,
        emailSelector: "#email",
        passwordSelector: "#password",
        submitSelector: "#submit",
      },
      recordVideo: { destinationPath: join(directory, "run.webm") },
    });
  }, 60_000);

  afterAll(async () => {
    await browser.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("keeps the password of a hidden login form out of the trace", async () => {
    const { stdout } = await promisify(execFile)("unzip", ["-p", tracePath], { maxBuffer: 64 * 1024 * 1024 });

    expect(stdout).toContain("Signed in marker");
    expect(stdout).not.toContain(PASSWORD);
  });

  it("stores the trace readable by its owner only, with no staging directory left", async () => {
    expect((await stat(tracePath)).mode & 0o777).toBe(0o600);
    expect((await stat(join(tracePath, ".."))).mode & 0o777).toBe(0o700);
    expect((await readdir(join(tracePath, ".."))).toSorted()).toEqual(["run.trace.zip", "run.webm"]);
  });
});
