import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { AuthoredTargetServer } from "./authoredTargetServer.js";

const page = (body: string): string => `<!doctype html><html lang="en"><head><title>Orders</title></head><body>${body}</body></html>`;

const RECORD = `<p id="log"></p>
<script>
document.addEventListener("click", (event) => {
  const id = event.target.dataset.id;
  if (id) { document.getElementById("log").textContent = "clicked " + id; }
});
</script>`;

const ORDERS_HTML = page(`<h1>Orders</h1>
<table><tbody>
<tr><td>Order 41</td><td><button data-id="edit-41">Edit</button></td></tr>
<tr><td>Order 42</td><td><button data-id="edit-42">Edit</button></td></tr>
</tbody></table>
<section aria-label="Archive" id="archive"><button data-id="edit-old">Edit</button></section>
<button data-id="place">Place order</button>
<button data-id="delete">Delete</button>
<iframe title="Payment" src="/frame"></iframe>
${RECORD}`);

const FRAME_HTML = page(`<button data-id="framed">Edit</button>${RECORD}`);

function greetingHtml(cookie: string): string {
  return page(`<h1>${cookie.includes("session=ada") ? "Signed in as Ada" : "Signed out"}</h1>`);
}

export async function startAuthoringServer(): Promise<AuthoredTargetServer> {
  const visits = new Map<string, number>();
  const server = createServer((request, response) => {
    const url = request.url ?? "/";
    const visit = (visits.get(url) ?? 0) + 1;
    visits.set(url, visit);
    const isUnavailable = url.startsWith("/flaky") && visit === 1;
    response.writeHead(isUnavailable ? 503 : 200, { "content-type": "text/html" });
    if (url.startsWith("/flaky")) {
      response.end(page(isUnavailable ? "<h1>Unavailable</h1>" : "<h1>Ready</h1>"));
    } else if (url.startsWith("/greeting")) {
      response.end(greetingHtml(request.headers.cookie ?? ""));
    } else {
      response.end(url === "/frame" ? FRAME_HTML : ORDERS_HTML);
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { baseUrl: `http://${host}`, host, close: () => new Promise((resolve) => server.close(() => resolve())) };
}
