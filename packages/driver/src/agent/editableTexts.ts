import type { Page } from "playwright";

export async function readEditableTexts(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const hosts = [...document.querySelectorAll("[contenteditable]:not([contenteditable='false'])")];
    return hosts.flatMap((host) => {
      const inside = [host, ...host.querySelectorAll("*")];
      const around: Element[] = [];
      for (let ancestor = host.parentElement; ancestor && ancestor !== document.body; ancestor = ancestor.parentElement) {
        around.push(ancestor);
      }
      const textNodes = inside.flatMap((element) => [...element.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE));
      const rendered = [...inside, ...around].filter((element) => element instanceof HTMLElement);
      return [...rendered.map((element) => element.innerText), ...textNodes.map((node) => node.textContent ?? "")];
    });
  });
}
