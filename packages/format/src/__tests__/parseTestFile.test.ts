import { describe, expect, it } from "vitest";
import { parseRabbitModule, parseRabbitTest } from "../parseTestFile.js";
import { expectOk, lines } from "./helpers.js";

const ENVIRONMENT = { BASE_URL: "http://localhost:5173", TEST_EMAIL: "guest@example.com" };

const SPEC_EXAMPLE = lines(
  "fileType: silly-rabbit/test/v1",
  "name: Guest checkout",
  'url: "{{ env.BASE_URL }}/"',
  "before:",
  "  - module: accept-cookies",
  "steps:",
  "  - navigate: /products",
  '  - click: Add "Blue Mug" to cart',
  "  - type:",
  "      target: Email field",
  '      value: "{{ env.TEST_EMAIL }}"',
  "  - select:",
  "      target: Country",
  "      option: Germany",
  "  - assert:",
  "      visible: Thank you for your order",
  "  - assert:",
  "      url: /order/confirmed",
  "  - assert:",
  "      ai: The cart badge shows 0 items",
);

function parseSteps(...steps: string[]) {
  const source = lines("fileType: silly-rabbit/test/v1", "name: t", "steps:", ...steps);
  return expectOk(parseRabbitTest({ file: "t.rabbit.yaml", source, env: ENVIRONMENT })).test.steps;
}

describe("parseRabbitTest: the spec example", () => {
  it("parses, templates env variables and reports the variable names sorted", () => {
    const { test, variableNames } = expectOk(parseRabbitTest({ file: "checkout.rabbit.yaml", source: SPEC_EXAMPLE, env: ENVIRONMENT }));

    expect(test.name).toBe("Guest checkout");
    expect(test.url).toBe("http://localhost:5173/");
    expect(test.before).toEqual([{ module: "accept-cookies" }]);
    expect(test.steps).toHaveLength(7);
    expect(test.steps[2]).toEqual({ type: { target: "Email field", value: "guest@example.com" } });
    expect(variableNames).toEqual(["BASE_URL", "TEST_EMAIL"]);
  });
});

describe("parseRabbitTest: every step kind", () => {
  it("navigate, click, hover", () => {
    expect(parseSteps("  - navigate: /a", "  - click: Save", "  - hover: Menu")).toEqual([{ navigate: "/a" }, { click: "Save" }, { hover: "Menu" }]);
  });

  it("type and select", () => {
    expect(parseSteps("  - type: { target: Name, value: Ada }", "  - select: { target: Country, option: Germany }")).toEqual([
      { type: { target: "Name", value: "Ada" } },
      { select: { target: "Country", option: "Germany" } },
    ]);
  });

  it("type accepts an empty value", () => {
    expect(parseSteps('  - type: { target: Name, value: "" }')).toEqual([{ type: { target: "Name", value: "" } }]);
  });

  it("press as a key name and as { key, target }", () => {
    expect(parseSteps("  - press: Enter", "  - press: { key: Tab, target: Email }")).toEqual([
      { press: "Enter" },
      { press: { key: "Tab", target: "Email" } },
    ]);
  });

  it("wait up to the 10,000 ms maximum", () => {
    expect(parseSteps("  - wait: 1", "  - wait: 10000")).toEqual([{ wait: 1 }, { wait: 10_000 }]);
  });

  it("every assert form", () => {
    expect(
      parseSteps(
        "  - assert: { visible: Welcome }",
        "  - assert: { visible: { role: heading, name: Welcome } }",
        "  - assert: { notVisible: Error }",
        "  - assert: { url: /home }",
        "  - assert: { count: { role: listitem, name: Product, n: 3 } }",
        "  - assert: { ai: The page looks right }",
      ),
    ).toHaveLength(6);
  });

  it("module with with: params", () => {
    expect(parseSteps("  - module: login", "    with: { user: ada, retries: 2, remember: true }")).toEqual([
      { module: "login", with: { user: "ada", retries: 2, remember: true } },
    ]);
  });
});

describe("parseRabbitModule", () => {
  it("parses a module file", () => {
    const source = lines("fileType: silly-rabbit/module/v1", "name: accept-cookies", "steps:", "  - click: Accept all");
    expect(expectOk(parseRabbitModule({ file: "m.rabbit.yaml", source, env: {} })).module.steps).toEqual([{ click: "Accept all" }]);
  });
});
