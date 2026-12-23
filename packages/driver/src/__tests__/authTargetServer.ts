import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

export interface AuthTargetServer {
  baseUrl: string;
  revokeSessions: () => void;
  close: () => Promise<void>;
}

const DASHBOARD_HTML = `<!doctype html><html><body><h1>Dashboard</h1><p id="token"></p>
<script>document.getElementById("token").textContent = localStorage.getItem("token") ?? "no-token";</script></body></html>`;

const SSO_HTML = `<!doctype html><html><body><h1>Signed in</h1>
<script>localStorage.setItem("token", "local-storage-token");</script></body></html>`;

const LOGIN_HTML = `<!doctype html><html><body><h1>Sign in</h1>
<label>Email <input type="email" name="email" /></label>
<label>Password <input type="password" name="password" /></label><button type="submit">Sign in</button></body></html>`;

const TWO_PASSWORD_FIELDS_HTML = `<!doctype html><html><body><h1>Change password</h1>
<label>New <input type="password" name="new" /></label><label>Confirm <input type="password" name="confirm" /></label></body></html>`;

function readCookie(request: IncomingMessage, name: string): string | undefined {
  const pairs = (request.headers.cookie ?? "").split(";").map((entry) => entry.trim().split("="));
  return pairs.find(([key]) => key === name)?.[1];
}

function sendHtml(response: ServerResponse, html: string, status = 200): void {
  response.writeHead(status, { "content-type": "text/html" });
  response.end(html);
}

export async function startAuthTargetServer(): Promise<AuthTargetServer> {
  const validSessions = new Set<string>();

  const server = createServer((request, response) => {
    const path = new URL(request.url ?? "/", "http://localhost").pathname;
    const isSignedIn = validSessions.has(readCookie(request, "session") ?? "");

    if (path === "/sso") {
      const session = randomUUID();
      validSessions.add(session);
      response.setHeader("set-cookie", `session=${session}; Path=/; HttpOnly`);
      sendHtml(response, SSO_HTML);
    } else if (path === "/dashboard" || path === "/") {
      if (isSignedIn) {
        sendHtml(response, DASHBOARD_HTML);
      } else {
        response.writeHead(302, { location: "/login" });
        response.end();
      }
    } else if (path === "/login" || path === "/inline-login") {
      sendHtml(response, LOGIN_HTML);
    } else if (path === "/unauthorized") {
      sendHtml(response, "<html><body><p>nope</p></body></html>", 401);
    } else if (path === "/settings") {
      sendHtml(response, TWO_PASSWORD_FIELDS_HTML);
    } else if (path === "/public") {
      sendHtml(response, "<html><body><h1>Public</h1></body></html>");
    } else {
      sendHtml(response, "not found", 404);
    }
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;

  return {
    baseUrl: `http://127.0.0.1:${port}`,
    revokeSessions: () => validSessions.clear(),
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.closeAllConnections();
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}
