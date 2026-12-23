import type { ActionDescriptor } from "@silly-rabbit/driver";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { rollback } from "../rollback.js";

const TABLE_PAGE = `
  <html><body>
    <h1>Locations</h1>
    <table>
      <tr><th>Name</th><th>Actions</th></tr>
      <tr>
        <td>silly-rabbit-test-a1b2c3d4 Acme HQ</td>
        <td><button type="button" onclick="this.closest('tr').remove()">Delete</button></td>
      </tr>
      <tr>
        <td>Existing Warehouse</td>
        <td><button type="button" onclick="this.closest('tr').remove()">Delete</button></td>
      </tr>
    </table>
  </body></html>
`;

const CONFIRM_OUTSIDE_DIALOG_PAGE = `
  <html><body>
    <h1>Locations</h1>
    <table>
      <tr><th>Name</th><th>Actions</th></tr>
      <tr>
        <td>silly-rabbit-test-outside Item</td>
        <td><button type="button" onclick="document.getElementById('confirm-row').style.display = 'inline'">Delete</button></td>
      </tr>
    </table>
    <button id="confirm-row" type="button" style="display:none" onclick="document.querySelector('tr:nth-child(2)').remove()">OK</button>
    <button id="unrelated" type="button" onclick="document.title = 'unrelated clicked'">Yes</button>
  </body></html>
`;

const DIALOG_WITH_LOOSE_NAMES_PAGE = `
  <html><body>
    <h1>Locations</h1>
    <table>
      <tr><th>Name</th><th>Actions</th></tr>
      <tr>
        <td>silly-rabbit-test-loose Item</td>
        <td><button type="button" onclick="document.getElementById('dialog').style.display = 'block'">Delete</button></td>
      </tr>
    </table>
    <div id="dialog" role="dialog" aria-label="Pending" style="display:none">
      <button type="button" onclick="document.title = 'wrong button clicked'">Yes, keep everything archived</button>
    </div>
  </body></html>
`;

describe("rollback safety (marker-only cleanup, verified flag, dialog-scoped confirm), real chromium", () => {
  let browser: Browser;
  let page: Page;

  beforeAll(async () => {
    browser = await chromium.launch();
    page = await browser.newPage();
  });

  afterAll(async () => {
    await browser.close();
  });

  it("an empty marker never matches a row, so nothing is deleted", async () => {
    await page.setContent(TABLE_PAGE);
    const result = await rollback(page, { kind: "marker", marker: "" });
    expect(result).toEqual({ status: "FAILED", reason: "row not found" });
    expect(await page.getByRole("row").count()).toBe(3);
  });

  it("passes the real verified flag (true) when the marker is found on exactly one live row", async () => {
    await page.setContent(TABLE_PAGE);
    const flags: boolean[] = [];
    await rollback(
      page,
      { kind: "marker", marker: "silly-rabbit-test-a1b2c3d4" },
      {
        onBeforeRollbackDelete: (_action, verifiedMarkerMatch) => {
          flags.push(verifiedMarkerMatch);
        },
      },
    );
    expect(flags).toEqual([true]);
  });

  it("returns FAILED without calling the hook or clicking when the marker is only in the accessibility tree, not live text", async () => {
    await page.setContent(`
      <html><body>
        <table>
          <tr><th>Name</th><th>Actions</th></tr>
          <tr aria-label="silly-rabbit-test-ghost">
            <td>Hidden marker row</td>
            <td><button type="button" onclick="this.closest('tr').remove()">Delete</button></td>
          </tr>
        </table>
      </body></html>
    `);
    const flags: boolean[] = [];
    const result = await rollback(
      page,
      { kind: "marker", marker: "silly-rabbit-test-ghost" },
      {
        onBeforeRollbackDelete: (_action, verifiedMarkerMatch) => {
          flags.push(verifiedMarkerMatch);
        },
      },
    );
    expect(flags).toEqual([]);
    expect(result).toEqual({ status: "FAILED", reason: "marker not verified on a single live row" });
    expect(await page.getByRole("row").count()).toBe(2);
  });

  it("does not click a confirm-shaped button that sits outside any dialog", async () => {
    await page.setContent(CONFIRM_OUTSIDE_DIALOG_PAGE);
    const result = await rollback(page, { kind: "marker", marker: "silly-rabbit-test-outside" });
    expect(result).toEqual({ status: "FAILED", reason: "delete did not take effect" });
    expect(await page.title()).not.toBe("unrelated clicked");
    expect(await page.getByRole("row").count()).toBe(2);
  });

  it("does not click a dialog button whose name merely contains confirm/yes/ok (strict anchored match)", async () => {
    await page.setContent(DIALOG_WITH_LOOSE_NAMES_PAGE);
    const result = await rollback(page, { kind: "marker", marker: "silly-rabbit-test-loose" });
    expect(result).toEqual({ status: "FAILED", reason: "delete did not take effect" });
    expect(await page.title()).not.toBe("wrong button clicked");
  });

  it("routes the dialog confirm click through onBeforeRollbackDelete as a verified rollback action", async () => {
    await page.setContent(`
      <html><body>
        <table>
          <tr><th>Name</th><th>Actions</th></tr>
          <tr>
            <td>silly-rabbit-test-routed Item</td>
            <td><button type="button" onclick="document.getElementById('dialog').style.display = 'block'">Delete</button></td>
          </tr>
        </table>
        <div id="dialog" role="alertdialog" aria-label="Sure?" style="display:none">
          <button type="button" onclick="document.querySelector('tr:nth-child(2)').remove()">Yes</button>
        </div>
      </body></html>
    `);
    const calls: { action: ActionDescriptor; verifiedMarkerMatch: boolean }[] = [];
    const result = await rollback(
      page,
      { kind: "marker", marker: "silly-rabbit-test-routed" },
      {
        onBeforeRollbackDelete: (action, verifiedMarkerMatch) => {
          calls.push({ action, verifiedMarkerMatch });
        },
      },
    );
    expect(result).toEqual({ status: "OK" });
    expect(calls).toEqual([
      { action: { role: "button", accessibleName: "Delete" }, verifiedMarkerMatch: true },
      { action: { role: "button", accessibleName: "Yes" }, verifiedMarkerMatch: true },
    ]);
  });

  it("a rejecting onBeforeRollbackDelete hook blocks the delete click", async () => {
    await page.setContent(TABLE_PAGE);
    await expect(
      rollback(
        page,
        { kind: "marker", marker: "silly-rabbit-test-a1b2c3d4" },
        {
          onBeforeRollbackDelete: () => {
            throw new Error("blocked");
          },
        },
      ),
    ).rejects.toThrow("blocked");
    expect(await page.getByRole("row").count()).toBe(3);
  });
});
