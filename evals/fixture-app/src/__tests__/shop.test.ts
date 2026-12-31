import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startFixtureShop, type FixtureShop } from "../shop.js";

describe("fixture shop server", () => {
  let shop: FixtureShop;
  let cookie: string;

  beforeAll(async () => {
    shop = await startFixtureShop();
    const response = await fetch(`${shop.url}/login`, { method: "POST", body: "email=a%40b.invalid&password=x", redirect: "manual" });
    cookie = response.headers.get("set-cookie")?.split(";")[0] ?? "";
  });

  afterAll(async () => {
    await shop.close();
  });

  const page = async (path: string) => (await fetch(`${shop.url}${path}`, { headers: { cookie } })).text();

  it("requires signing in first", async () => {
    const response = await fetch(`${shop.url}/checkout`, { redirect: "manual" });

    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("/login");
  });

  it("applies a mutation and restores the original pages when it is reverted", async () => {
    const original = await page("/products");

    shop.setMutation("renamed-button");
    const renamed = await page("/products");
    shop.setMutation("none");

    expect(renamed).toContain("Add to basket");
    expect(await page("/products")).toBe(original);
  });
});
