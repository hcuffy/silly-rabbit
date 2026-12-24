import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

export const SECRET_COOKIE_VALUE = "cookie-secret-abc123";
export const SECRET_QUERY_VALUE = "query-secret-xyz789";

export interface AuditTargetServer {
  baseUrl: string;
  host: string;
  close: () => Promise<void>;
}

const HOME_HTML = `<!doctype html><html><head><title>Defective target</title>
<link rel="stylesheet" href="/missing.css"></head><body>
<h1>Defective target</h1>
<p>${"Lorem ipsum dolor sit amet. ".repeat(40)}</p>
<a href="https://example.test/" target="_blank" rel="opener">External</a>
<script src="/big.js"></script>
<script src="/slow.js"></script>
<script>
history.replaceState(null, "", "/?token=${SECRET_QUERY_VALUE}&page=2");
fetch("/api/boom").catch(() => undefined);
setTimeout(() => {
  const banner = document.createElement("div");
  banner.style.height = "400px";
  banner.textContent = "late banner";
  document.body.insertBefore(banner, document.body.firstChild);
}, 150);
</script></body></html>`;

const NODE_STACK_TRACE =
  "Error: database exploded\n    at Object.<anonymous> (/srv/app/server.js:10:5)\n    at Module._compile (node:internal/modules/cjs/loader:1:1)";

function respondAfter(delayMs: number, send: () => void): void {
  setTimeout(send, delayMs);
}

function sendHome(response: ServerResponse): void {
  response.writeHead(200, {
    "content-type": "text/html",
    "x-powered-by": "Express",
    server: "nginx/1.18.0",
    "set-cookie": [`sessionid=${SECRET_COOKIE_VALUE}; Path=/`, "theme=dark; Path=/"],
  });
  response.end(HOME_HTML);
}

export async function startAuditTargetServer(): Promise<AuditTargetServer> {
  const server = createServer((request, response) => {
    const { pathname } = new URL(request.url ?? "/", "http://localhost");
    if (pathname === "/") {
      respondAfter(120, () => sendHome(response));
    } else if (pathname === "/big.js") {
      response.writeHead(200, { "content-type": "application/javascript" });
      response.end(`/*${"x".repeat(200_000)}*/`);
    } else if (pathname === "/slow.js") {
      respondAfter(700, () => {
        response.writeHead(200, { "content-type": "application/javascript" });
        response.end("/* slow */");
      });
    } else if (pathname === "/embed") {
      response.writeHead(200, { "content-type": "text/html" });
      response.end(`<!doctype html><h1>Embed</h1><iframe src="${new URL(request.url ?? "/", "http://localhost").searchParams.get("src")}"></iframe>`);
    } else if (pathname === "/frame") {
      response.writeHead(200, { "content-type": "text/html" });
      response.end('<!doctype html><h1>Frame</h1><script src="/big.js"></script>');
    } else if (pathname === "/api/chunked-boom") {
      response.writeHead(500, { "content-type": "text/plain" });
      response.write(NODE_STACK_TRACE);
      response.end("x".repeat(3_000_000));
    } else if (pathname === "/api/late-boom") {
      response.writeHead(500, { "content-type": "application/json" });
      response.end(NODE_STACK_TRACE);
    } else if (pathname === "/api/boom") {
      response.writeHead(500, { "content-type": "text/plain" });
      response.end(NODE_STACK_TRACE);
    } else {
      response.writeHead(404, { "content-type": "text/plain" });
      response.end("not found");
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    host: `127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
