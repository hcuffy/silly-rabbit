import { parseAriaSnapshot, type AriaNode } from "@silly-rabbit/engine";
import type { ActionDescriptor } from "@silly-rabbit/driver";
import type { Page } from "playwright";
import { collectByRole, detectCardGroup, detectTable } from "./researchTable.js";
import type { PlaywrightRole } from "./happyPathExecutor.js";

export interface RollbackLocator {
  kind: "marker";
  marker: string;
}

export type RollbackResult = { status: "OK" } | { status: "FAILED"; reason: string };

export interface RollbackOptions {
  onBeforeRollbackDelete?: (action: ActionDescriptor, verifiedMarkerMatch: boolean) => Promise<void> | void;
}

const DELETE_AFFORDANCE_PATTERN = /delete|remove|trash|lösch|entfern/i;
const CONFIRM_BUTTON_NAME_PATTERN = /^(confirm|yes|ok|ja|bestätigen)$/i;

function isHeaderRow(row: AriaNode): boolean {
  return row.children.length > 0 && row.children.every((child) => child.role === "columnheader");
}

function findCandidateRows(tree: AriaNode): { role: string; nodes: AriaNode[] } | undefined {
  const table = detectTable(tree);
  if (table) {
    const rowRole = table.element.role === "table" ? "row" : table.element.role;
    const rows: AriaNode[] = [];
    collectByRole(table.consumedNode, rowRole, rows);
    return { role: rowRole, nodes: rows.filter((row) => !isHeaderRow(row)) };
  }

  const card = detectCardGroup(tree);
  if (card) {
    const nodes: AriaNode[] = [];
    collectByRole(card.consumedNode, card.element.role, nodes);
    return { role: card.element.role, nodes };
  }

  return undefined;
}

function collectLeafTexts(node: AriaNode, out: string[]): void {
  if (node.name) {
    out.push(node.name);
  }
  for (const child of node.children) {
    collectLeafTexts(child, out);
  }
}

function matchesMarker(row: AriaNode, marker: string): boolean {
  const texts: string[] = [];
  collectLeafTexts(row, texts);
  return texts.some((text) => text.includes(marker));
}

function matchesLocator(row: AriaNode, locator: RollbackLocator): boolean {
  return locator.marker.length > 0 && matchesMarker(row, locator.marker);
}

function findDeleteButtonName(row: AriaNode): string | undefined {
  const buttons: AriaNode[] = [];
  collectByRole(row, "button", buttons);
  return buttons.find((button) => button.name && DELETE_AFFORDANCE_PATTERN.test(button.name))?.name;
}

async function locateCandidates(page: Page, locator: RollbackLocator): Promise<{ role: string; nodes: AriaNode[] }> {
  const snapshot = await page.ariaSnapshot({ boxes: true });
  const tree = parseAriaSnapshot(snapshot);
  const found = findCandidateRows(tree);
  if (!found) {
    return { role: "row", nodes: [] };
  }
  return { role: found.role, nodes: found.nodes.filter((row) => matchesLocator(row, locator)) };
}

async function clickDialogConfirmation(page: Page, options: RollbackOptions): Promise<void> {
  const dialog = page.getByRole("dialog").or(page.getByRole("alertdialog"));
  const confirmButtons = dialog.getByRole("button", { name: CONFIRM_BUTTON_NAME_PATTERN });
  if ((await confirmButtons.count()) !== 1 || !(await confirmButtons.isVisible())) {
    return;
  }
  const accessibleName = (await confirmButtons.textContent())?.trim() ?? "";
  await options.onBeforeRollbackDelete?.({ role: "button", accessibleName }, true);
  await confirmButtons.click();
}

export async function rollback(page: Page, locator: RollbackLocator, options: RollbackOptions = {}): Promise<RollbackResult> {
  const candidates = await locateCandidates(page, locator);
  if (candidates.nodes.length === 0) {
    return { status: "FAILED", reason: "row not found" };
  }
  if (candidates.nodes.length > 1) {
    return { status: "FAILED", reason: "ambiguous match" };
  }

  const [row] = candidates.nodes;
  const deleteButtonName = row ? findDeleteButtonName(row) : undefined;
  if (!row || !deleteButtonName) {
    return { status: "FAILED", reason: "row not found" };
  }

  const rowLocator = page.getByRole(candidates.role as PlaywrightRole).filter({ hasText: locator.marker });
  const verifiedMarkerMatch = matchesLocator(row, locator) && (await rowLocator.count()) === 1;

  const action: ActionDescriptor = { role: "button", accessibleName: deleteButtonName };
  await options.onBeforeRollbackDelete?.(action, verifiedMarkerMatch);
  if (!verifiedMarkerMatch) {
    return { status: "FAILED", reason: "marker not verified on a single live row" };
  }
  await rowLocator.getByRole("button", { name: deleteButtonName }).click();

  await clickDialogConfirmation(page, options);
  await page.waitForLoadState("networkidle").catch(() => undefined);

  const verified = await locateCandidates(page, locator);
  return verified.nodes.length > 0 ? { status: "FAILED", reason: "delete did not take effect" } : { status: "OK" };
}
