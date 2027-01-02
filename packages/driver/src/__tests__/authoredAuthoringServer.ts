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

const row = (id: number, status: string): string =>
  `<tr><td>Order ${id}</td><td>${status}</td><td><button data-id="row-${id}">Edit</button></td></tr>`;

const TABLE = `<table><tbody>${row(42, "Paid")}${row(4, "Open")}</tbody></table>`;

const SIMILAR_HTML = page(`${TABLE}
<ul aria-label="Plain"><li>Order 42</li><li>Order 4</li></ul>
<ul aria-label="Actions"><li>Order 42<button data-id="item-42">View</button></li><li>Order 4<button data-id="item-4">View</button></li></ul>
<ul><li>Bob's "gift"<button data-id="quoted">Open</button></li></ul>
<iframe title="Framed orders" src="/framed-similar"></iframe>
${RECORD}`);

const FRAMED_SIMILAR_HTML = page(`${TABLE}${RECORD}`);

function foreignFrameHtml(host: string): string {
  return page(`<a href="http://blocked.invalid/">Leave site</a>
<iframe title="Foreign" src="http://${host.replace("127.0.0.1", "localhost")}/frame"></iframe>`);
}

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
      const pages: Record<string, string> = {
        "/frame": FRAME_HTML,
        "/similar": SIMILAR_HTML,
        "/framed-similar": FRAMED_SIMILAR_HTML,
        "/foreign": foreignFrameHtml(request.headers.host ?? ""),
      };
      response.end(pages[url] ?? ORDERS_HTML);
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { baseUrl: `http://${host}`, host, close: () => new Promise((resolve) => server.close(() => resolve())) };
}
