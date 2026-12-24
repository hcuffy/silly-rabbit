import { describe, expect, it } from "vitest";
import { detectStackTraceKind, evaluateServerErrorBody, MAX_INSPECTED_BODY_CHARACTERS } from "../../audit/stackTraceDetection.js";

const NODE_TRACE = "Error: boom\n    at Object.<anonymous> (/srv/app/server.js:10:5)\n    at Module._compile (node:internal/modules/cjs/loader:1:1)";
const PYTHON_TRACE = 'Traceback (most recent call last):\n  File "app.py", line 3, in <module>\nValueError: x';
const JAVA_TRACE = "java.lang.NullPointerException\n\tat com.example.Service.run(Service.java:42)";
const DOTNET_TRACE = "System.NullReferenceException\n   at App.Controller.Get() in C:\\src\\Controller.cs:line 17";
const PHP_TRACE = "Fatal error: Uncaught Exception in /var/www/index.php on line 12";
const RUBY_TRACE = "app/models/user.rb:12:in `save'";

describe("detectStackTraceKind", () => {
  it.each([
    ["node", NODE_TRACE],
    ["python", PYTHON_TRACE],
    ["java", JAVA_TRACE],
    ["dotnet", DOTNET_TRACE],
    ["php", PHP_TRACE],
    ["ruby", RUBY_TRACE],
  ])("detects a %s stack trace", (kind, body) => {
    expect(detectStackTraceKind(body)).toBe(kind);
  });

  it("does not flag a friendly error page", () => {
    expect(detectStackTraceKind("<h1>Something went wrong</h1><p>Please try again later.</p>")).toBeUndefined();
  });

  it("only inspects a bounded prefix of the body", () => {
    expect(detectStackTraceKind(`${"x".repeat(MAX_INSPECTED_BODY_CHARACTERS + 10)}${PYTHON_TRACE}`)).toBeUndefined();
  });
});

describe("evaluateServerErrorBody", () => {
  it("flags a 5xx html or json response and never stores the body", () => {
    const signal = evaluateServerErrorBody({
      url: "https://app.example.com/api/x?token=abc",
      status: 500,
      contentType: "text/html",
      body: NODE_TRACE,
    });
    expect(signal?.rule).toBe("stack-trace-exposed");
    expect(JSON.stringify(signal)).not.toContain("server.js");
    expect(JSON.stringify(signal)).not.toContain("token=abc");
  });

  it("ignores non-5xx responses and binary content types", () => {
    expect(evaluateServerErrorBody({ url: "https://a.test/x", status: 404, contentType: "text/html", body: NODE_TRACE })).toBeUndefined();
    expect(evaluateServerErrorBody({ url: "https://a.test/x", status: 500, contentType: "image/png", body: NODE_TRACE })).toBeUndefined();
  });

  it("ignores a 5xx response without a stack trace", () => {
    expect(evaluateServerErrorBody({ url: "https://a.test/x", status: 503, contentType: "text/html", body: "Service unavailable" })).toBeUndefined();
  });
});
