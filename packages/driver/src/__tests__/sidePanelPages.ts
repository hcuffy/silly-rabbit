import type { Browser, Page } from "playwright";
import { attachCapture, captureObservation } from "../capture.js";
import { settlePage } from "../settlePage.js";

export const BASE_URL = "http://panel.local";
const TIMER_DELAY_MS = 1500;
export const SIDEBAR = "<aside><a href='/help'>Help</a></aside>";

export function later(script: string): string {
  return `setTimeout(() => { ${script} }, ${TIMER_DELAY_MS});`;
}

export function addToBody(html: string): string {
  return `document.body.insertAdjacentHTML("beforeend", ${JSON.stringify(html)});`;
}

export function renderMain(html: string): string {
  return `document.querySelector("main").innerHTML = ${JSON.stringify(html)};`;
}

export function routerPage(onClick: string, extra = ""): string {
  return `<html><head><meta charset="utf-8"><title>Shop</title></head><body>
<nav><a href="/orders">Orders</a></nav>
<main><h1>Home</h1></main>
${extra}
<script>
document.querySelector("a").addEventListener("click", (event) => {
  event.preventDefault();
  history.pushState({}, "", "/orders");
  ${onClick}
});
</script>
</body></html>`;
}

export async function navigate(browser: Browser, body: string, beforeClick = "") {
  const page: Page = await browser.newPage();
  await page.route(`${BASE_URL}/**`, (route) => route.fulfill({ contentType: "text/html", body }));
  await page.goto(BASE_URL);
  await settlePage(page);
  await page.evaluate(beforeClick);
  await page.getByRole("link", { name: "Orders" }).click();
  const startedAt = performance.now();
  const handle = attachCapture(page);
  await settlePage(page);
  const observation = await captureObservation(page, handle);
  return { page, observation, elapsed: performance.now() - startedAt };
}
