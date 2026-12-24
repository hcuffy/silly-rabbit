import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

export const SECRET_COOKIE_VALUE = "backend-cookie-secret-abc123";
export const SECRET_QUERY_VALUE = "backend-query-secret-xyz789";

export interface AuditTargetFixture {
  baseUrl: string;
  host: string;
  close: () => Promise<void>;
}

const PAGE_HTML = `<!doctype html><html><head><title>Defective</title></head><body>
<h1>Defective target</h1><p>${"Lorem ipsum dolor sit amet. ".repeat(40)}</p>
<script src="/big.js"></script><script src="/slow.js"></script>
<script>
history.replaceState(null, "", "/?token=${SECRET_QUERY_VALUE}");
setTimeout(() => {
  const banner = document.createElement("div");
  banner.style.height = "400px";
  document.body.insertBefore(banner, document.body.firstChild);
}, 150);
</script></body></html>`;

export async function startAuditTargetFixture(): Promise<AuditTargetFixture> {
  const server = createServer((request, response) => {
    const { pathname } = new URL(request.url ?? "/", "http://localhost");
    if (pathname === "/") {
      setTimeout(() => {
        response.writeHead(200, {
          "content-type": "text/html",
          "x-powered-by": "Express",
          "set-cookie": `sessionid=${SECRET_COOKIE_VALUE}; Path=/`,
        });
        response.end(PAGE_HTML);
      }, 120);
    } else if (pathname === "/big.js") {
      response.writeHead(200, { "content-type": "application/javascript" });
      response.end(`/*${"x".repeat(200_000)}*/`);
    } else if (pathname === "/slow.js") {
      setTimeout(() => {
        response.writeHead(200, { "content-type": "application/javascript" });
        response.end("/* slow */");
      }, 700);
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
