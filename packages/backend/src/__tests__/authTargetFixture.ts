import { saveLoginState, startLoginCapture } from "@silly-rabbit/driver";
import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

export interface AuthTargetFixture {
  baseUrl: string;
  host: string;
  revokeSessions: () => void;
  close: () => Promise<void>;
}

const DASHBOARD_HTML = `<!doctype html><html><body><nav><a href="/public">Public</a></nav><h1>Dashboard</h1></body></html>`;
const SSO_HTML = `<!doctype html><html><body><h1>Signed in</h1><script>localStorage.setItem("token", "local-storage-token");</script></body></html>`;
const LOGIN_HTML = `<!doctype html><html><body><h1>Sign in</h1>
<input type="email" name="email" /><input type="password" name="password" /></body></html>`;
const PUBLIC_HTML = `<!doctype html><html><body><h1>Public</h1></body></html>`;

function readCookie(request: IncomingMessage, name: string): string | undefined {
  const pairs = (request.headers.cookie ?? "").split(";").map((entry) => entry.trim().split("="));
  return pairs.find(([key]) => key === name)?.[1];
}

function sendHtml(response: ServerResponse, html: string): void {
  response.writeHead(200, { "content-type": "text/html" });
  response.end(html);
}

export async function startAuthTargetFixture(): Promise<AuthTargetFixture> {
  const validSessions = new Set<string>();

  const server = createServer((request, response) => {
    const path = new URL(request.url ?? "/", "http://localhost").pathname;
    const isSignedIn = validSessions.has(readCookie(request, "session") ?? "");

    if (path === "/sso") {
      const session = randomUUID();
      validSessions.add(session);
      response.setHeader("set-cookie", `session=${session}; Path=/; HttpOnly`);
      sendHtml(response, SSO_HTML);
    } else if (path === "/dashboard" && isSignedIn) {
      sendHtml(response, DASHBOARD_HTML);
    } else if (path === "/dashboard") {
      response.writeHead(302, { location: "/login" });
      response.end();
    } else if (path === "/login") {
      sendHtml(response, LOGIN_HTML);
    } else if (path === "/public") {
      sendHtml(response, PUBLIC_HTML);
    } else {
      response.writeHead(404);
      response.end("not found");
    }
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;

  return {
    baseUrl: `http://127.0.0.1:${port}`,
    host: `127.0.0.1:${port}`,
    revokeSessions: () => validSessions.clear(),
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.closeAllConnections();
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}

export async function seedLoginState(fixture: AuthTargetFixture, directory: string, profileId: string): Promise<void> {
  const session = await startLoginCapture({ loginUrl: `${fixture.baseUrl}/sso`, allowedDomains: [fixture.host], headless: true });
  try {
    const { storageState, capturedFromOrigin } = await session.snapshot();
    await saveLoginState(directory, profileId, { targetOrigin: fixture.baseUrl, capturedFromOrigin, storageState });
  } finally {
    await session.close();
  }
}
