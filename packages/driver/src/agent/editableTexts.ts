import type { Page } from "playwright";

export async function readEditableTexts(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const hosts = [...document.querySelectorAll<HTMLElement>("[contenteditable]:not([contenteditable='false'])")];
    return hosts.flatMap((host) => {
      const inside = [host, ...host.querySelectorAll<HTMLElement>("*")];
      const around: HTMLElement[] = [];
      for (let ancestor = host.parentElement; ancestor && ancestor !== document.body; ancestor = ancestor.parentElement) {
        around.push(ancestor);
      }
      const textNodes = inside.flatMap((element) => [...element.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE));
      return [...[...inside, ...around].map((element) => element.innerText), ...textNodes.map((node) => node.textContent ?? "")];
    });
  });
}
