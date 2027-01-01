import { describe, expect, it } from "vitest";
import type { FormatError } from "../errors.js";
import { parseRabbitModule, parseRabbitTest } from "../parseTestFile.js";
import { expectErrors, lines } from "./helpers.js";

const HEAD = ["fileType: silly-rabbit/test/v1", "name: t"];

function errorsFor(content: string[], env: Record<string, string | undefined> = {}): FormatError[] {
  return expectErrors(parseRabbitTest({ file: "t.rabbit.yaml", source: lines(...content), env }));
}

describe("parseRabbitTest: errors carry file, line and a readable message", () => {
  it("a missing environment variable names the variable, file and line", () => {
    const [error] = errorsFor([...HEAD, "steps:", "  - navigate: /a", '  - type: { target: Email, value: "{{ env.TEST_EMAIL }}" }']);

    expect(error).toMatchObject({ file: "t.rabbit.yaml", line: 5, message: "environment variable TEST_EMAIL is not set" });
  });

  it("an unsupported template expression is rejected", () => {
    const [error] = errorsFor([...HEAD, "steps:", '  - click: "{{ params.x }}"']);

    expect(error?.line).toBe(4);
    expect(error?.message).toContain("{{ params.x }}");
  });

  it.each(["act", "if", "while"])("reserved key %s is rejected with a Phase 2 message at its line", (key) => {
    const [error] = errorsFor([...HEAD, "steps:", "  - navigate: /a", `  - ${key}: something`]);

    expect(error).toMatchObject({ line: 5 });
    expect(error?.message).toContain("Phase 2");
    expect(error?.message).toContain(`"${key}"`);
  });

  it("wait above 10,000 ms is rejected", () => {
    const [error] = errorsFor([...HEAD, "steps:", "  - wait: 10001"]);

    expect(error?.line).toBe(4);
  });

  it("an unknown step kind lists the valid kinds", () => {
    const [error] = errorsFor([...HEAD, "steps:", "  - clck: Save"]);

    expect(error?.line).toBe(4);
    expect(error?.message).toContain('unknown step "clck"');
    expect(error?.message).toContain("navigate");
  });

  it("two step kinds in one step are rejected", () => {
    const [error] = errorsFor([...HEAD, "steps:", "  - click: A", "    hover: B"]);

    expect(error?.message).toContain("exactly one kind");
  });

  it("an unknown key inside a step is reported at that key", () => {
    const errors = errorsFor([...HEAD, "steps:", "  - type:", "      target: Name", "      value: Ada", "      valeu: Ada"]);

    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ line: 7 });
    expect(errors[0]?.message).toContain('unknown key "valeu"');
  });

  it("a missing required field in a step is named", () => {
    const [error] = errorsFor([...HEAD, "steps:", "  - select:", "      target: Country"]);

    expect(error?.message).toBe('missing required field "option"');
  });

  it("an assert needs exactly one form", () => {
    const [none] = errorsFor([...HEAD, "steps:", "  - assert: {}"]);
    const [two] = errorsFor([...HEAD, "steps:", "  - assert: { visible: A, url: /b }"]);

    expect(none?.message).toContain("exactly one of");
    expect(two?.message).toContain("exactly one of");
  });

  it("a bad assert count is reported inside the assertion", () => {
    const [error] = errorsFor([...HEAD, "steps:", "  - assert: { count: { role: listitem, name: Row, n: -1 } }"]);

    expect(error?.line).toBe(4);
  });

  it("a step that is not a mapping is rejected", () => {
    const [error] = errorsFor([...HEAD, "steps:", "  - just text"]);

    expect(error?.message).toContain("mapping");
  });

  it("a missing name, a wrong fileType and empty steps are each reported", () => {
    const errors = errorsFor(["fileType: silly-rabbit/test/v2", "steps: []"]);
    const messages = errors.map((error) => error.message).join("\n");

    expect(messages).toContain("silly-rabbit/test/v1");
    expect(messages).toContain('missing required field "name"');
    expect(errors.length).toBeGreaterThanOrEqual(3);
  });

  it("a url that is neither http(s) nor a path is rejected", () => {
    const [error] = errorsFor([...HEAD, "url: example.com", "steps:", "  - click: A"]);

    expect(error).toMatchObject({ line: 3 });
  });

  it("before accepts only module steps", () => {
    const [error] = errorsFor([...HEAD, "before:", "  - click: A", "steps:", "  - click: B"]);

    expect(error?.line).toBe(4);
    expect(error?.message).toContain("unknown step");
  });

  it("YAML syntax errors and duplicate keys report a line", () => {
    const [syntax] = errorsFor(["name: [unclosed"]);
    const [duplicate] = errorsFor([...HEAD, "name: again", "steps:", "  - click: A"]);

    expect(syntax?.line).toBeGreaterThanOrEqual(1);
    expect(duplicate).toMatchObject({ line: 3 });
  });

  it("an empty file is reported", () => {
    expect(errorsFor([""])[0]?.message).toBe("file is empty");
  });

  it("a module file may nest module steps", () => {
    const source = lines("fileType: silly-rabbit/module/v1", "name: m", "steps:", "  - module: other");
    const result = parseRabbitModule({ file: "m.rabbit.yaml", source, env: {} });
    expect(result.ok).toBe(true);
  });

  it("only a module file may use {{ params.NAME }}", () => {
    const moduleSource = lines("fileType: silly-rabbit/module/v1", "name: m", "steps:", '  - click: "{{ params.label }}"');
    expect(parseRabbitModule({ file: "m.rabbit.yaml", source: moduleSource, env: {} }).ok).toBe(true);
    const testSource = lines("fileType: silly-rabbit/test/v1", "name: t", "steps:", '  - click: "{{ params.label }}"');
    expect(parseRabbitTest({ file: "t.rabbit.yaml", source: testSource, env: {} }).ok).toBe(false);
  });
});
