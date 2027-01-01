import type { AgentEndStateExpectation } from "@silly-rabbit/shared";
import { describe, expect, it } from "vitest";
import { evaluateEndState } from "../../agent/stateVerification.js";

const PAGE = [
  '- heading "Checkout" [level=1]',
  "- paragraph: Order could not be placed",
  `- 'heading "Step 2: Payment" [level=2]'`,
  '- button "Try \\"again\\""',
  "- paragraph:",
  '  - text: "Total: 5"',
  "- link:",
  "  - /url: /order",
].join("\n");

function verify(expectation: AgentEndStateExpectation, url = "http://t/order-failed?tab=items"): boolean {
  return evaluateEndState(expectation, {
    url,
    ariaText: PAGE,
    blockTexts: [],
    editableTexts: [],
    blank: false,
    signals: { consoleErrors: [], httpErrors: [] },
  }).verified;
}

describe("end state matching", () => {
  it("does not pass on a word inside a failure message", () => {
    expect(verify({ textVisible: "Order" })).toBe(false);
    expect(verify({ textVisible: "could not be" })).toBe(false);
  });

  it("matches the whole text or accessible name of one node, ignoring case and spacing", () => {
    expect(verify({ textVisible: "order could  not be placed" })).toBe(true);
    expect(verify({ textVisible: "Checkout" })).toBe(true);
    expect(verify({ textVisible: "Step 2: Payment" })).toBe(true);
    expect(verify({ textVisible: 'Try "again"' })).toBe(true);
    expect(verify({ textVisible: "Total: 5" })).toBe(true);
  });

  it("ignores node properties such as link targets", () => {
    expect(verify({ textVisible: "/order" })).toBe(false);
  });

  it("matches url fragments only on whole segments", () => {
    expect(verify({ urlContains: "/order" })).toBe(false);
    expect(verify({ urlContains: "order" })).toBe(false);
    expect(verify({ urlContains: "/order-failed" })).toBe(true);
    expect(verify({ urlContains: "tab=items" })).toBe(true);
    expect(verify({ urlContains: "/order" }, "http://t/order/42")).toBe(true);
  });

  it("never matches the scheme, host or a query value as a path", () => {
    expect(verify({ urlContains: "/dashboard" }, "http://t/login?next=/dashboard")).toBe(false);
    expect(verify({ urlContains: "http" }, "http://t/anything")).toBe(false);
    expect(verify({ urlContains: "t:3000" }, "http://t:3000/x")).toBe(false);
    expect(verify({ urlContains: "next=/dash" }, "http://t/login?next=/dashboard")).toBe(false);
  });

  it("treats a bare slash as no criterion at all", () => {
    expect(verify({ urlContains: "/" }, "http://t/anything")).toBe(false);
  });

  it("matches hash routes and whole query pairs", () => {
    expect(verify({ urlContains: "/orders" }, "http://t/app#/orders/7")).toBe(true);
    expect(verify({ urlContains: "#/orders" }, "http://t/app#/orders")).toBe(true);
    expect(verify({ urlContains: "/orders?tab=open" }, "http://t/orders?tab=open&page=2")).toBe(true);
    expect(verify({ urlContains: "tab=ope" }, "http://t/orders?tab=open")).toBe(false);
  });
});
