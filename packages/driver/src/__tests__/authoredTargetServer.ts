import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

export interface AuthoredTargetServer {
  baseUrl: string;
  host: string;
  close: () => Promise<void>;
}

const CHECKOUT_HTML = `<!doctype html><html lang="en"><head><title>Checkout</title></head><body>
<h1>Checkout</h1>
<label>Full name <input id="name"></label>
<label>Password <input id="secret" type="password"></label>
<label>Country <select id="country"><option>Germany</option><option>France</option></select></label>
<button type="button" id="continue">Continue</button>
<button type="button">Delete account</button>
<button type="button">Twin</button><button type="button">Twin</button>
<a href="https://blocked.invalid/">Leave site</a>
<div id="shadow-host"></div>
<div role="option" tabindex="0" class="danger">Delete option</div>
<input role="combobox" aria-label="Actions" aria-activedescendant="drop">
<div role="option" id="drop">Delete row</div>
<form action="/submitted" method="get">
<label>Passphrase <input name="passphrase" type="password"></label>
</form>
<div id="result"></div>
<script>
const markDestroyed = () => { const marker = document.createElement("p"); marker.textContent = "Destroyed"; document.body.append(marker); };
const shadow = document.getElementById("shadow-host").attachShadow({ mode: "open" });
shadow.innerHTML =
  '<button type="button">Delete shadow</button>' +
  '<form><input aria-label="Shadow field"><button type="submit">Delete record</button></form>';
shadow.querySelector("button").addEventListener("click", markDestroyed);
shadow.querySelector("form").addEventListener("submit", (event) => { event.preventDefault(); markDestroyed(); });
document.querySelector(".danger").addEventListener("keydown", markDestroyed);
const result = document.getElementById("result");
const show = () => {
  const name = document.getElementById("name").value;
  const country = document.getElementById("country").value;
  result.innerHTML = "<h2>Order confirmed</h2><ul><li>Item</li><li>Item</li></ul><p></p>";
  result.querySelector("p").textContent = name + " from " + country;
  history.pushState(null, "", "/done");
};
document.getElementById("continue").addEventListener("click", show);
document.getElementById("name").addEventListener("keydown", (event) => { if (event.key === "Enter") { show(); } });
</script></body></html>`;

const DELAYED_HTML = `<!doctype html><html lang="en"><head><title>Delayed</title></head><body>
<p id="spinner">Loading</p>
<script>
setTimeout(() => {
  document.getElementById("spinner").remove();
  const button = document.createElement("button");
  button.textContent = "Late button";
  const result = document.createElement("p");
  result.textContent = "Late result";
  button.addEventListener("click", () => setTimeout(() => document.body.append(result), 700));
  document.body.append(button);
}, 1500);
</script></body></html>`;

export async function startAuthoredTargetServer(): Promise<AuthoredTargetServer> {
  const server = createServer((request, response) => {
    response.writeHead(200, { "content-type": "text/html" });
    response.end(request.url?.startsWith("/delayed") ? DELAYED_HTML : CHECKOUT_HTML);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    baseUrl: `http://${host}`,
    host,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}
